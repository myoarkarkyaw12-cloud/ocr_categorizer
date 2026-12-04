import os
import cv2
import csv
import io
import json
import base64
import numpy as np
from PIL import Image
from flask import Flask, render_template, request, jsonify, Response
from google import genai
from google.genai import types

app = Flask(__name__)

# Set GEMINI_API_KEY in your environment, or paste your Google AI Studio key inside the quotes below for local testing:
GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY", "")
client = genai.Client(api_key=GEMINI_API_KEY) if GEMINI_API_KEY else genai.Client()


def order_points(pts):
    """Orders 4 coordinates: top-left, top-right, bottom-right, bottom-left."""
    rect = np.zeros((4, 2), dtype="float32")
    s = pts.sum(axis=1)
    rect[0] = pts[np.argmin(s)]
    rect[2] = pts[np.argmax(s)]
    diff = np.diff(pts, axis=1)
    rect[1] = pts[np.argmin(diff)]
    rect[3] = pts[np.argmax(diff)]
    return rect


def four_point_transform(image, pts):
    """Applies perspective warp to obtain a top-down view of the document."""
    rect = order_points(pts)
    (tl, tr, br, bl) = rect

    widthA = np.sqrt(((br[0] - bl[0]) ** 2) + ((br[1] - bl[1]) ** 2))
    widthB = np.sqrt(((tr[0] - tl[0]) ** 2) + ((tr[1] - tl[1]) ** 2))
    maxWidth = max(int(widthA), int(widthB))

    heightA = np.sqrt(((tr[0] - br[0]) ** 2) + ((tr[1] - br[1]) ** 2))
    heightB = np.sqrt(((tl[0] - bl[0]) ** 2) + ((tl[1] - bl[1]) ** 2))
    maxHeight = max(int(heightA), int(heightB))

    dst = np.array([
        [0, 0],
        [maxWidth - 1, 0],
        [maxWidth - 1, maxHeight - 1],
        [0, maxHeight - 1]
    ], dtype="float32")

    M = cv2.getPerspectiveTransform(rect, dst)
    return cv2.warpPerspective(image, M, (maxWidth, maxHeight))


def auto_crop_document(image):
    """Detects document edges in a wide-angle photo and crops/deskews it."""
    orig = image.copy()
    ratio = image.shape[0] / 500.0
    resized = cv2.resize(image, (int(image.shape[1] / ratio), 500))

    gray = cv2.cvtColor(resized, cv2.COLOR_BGR2GRAY)
    blurred = cv2.GaussianBlur(gray, (5, 5), 0)
    edged = cv2.Canny(blurred, 75, 200)

    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (5, 5))
    dilated = cv2.dilate(edged, kernel, iterations=1)

    contours, _ = cv2.findContours(dilated.copy(), cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
    contours = sorted(contours, key=cv2.contourArea, reverse=True)[:5]

    screen_cnt = None
    image_area = resized.shape[0] * resized.shape[1]

    for c in contours:
        peri = cv2.arcLength(c, True)
        approx = cv2.approxPolyDP(c, 0.02 * peri, True)
        if len(approx) == 4 and cv2.contourArea(c) > (image_area * 0.15):
            screen_cnt = approx
            break

    if screen_cnt is not None:
        warped = four_point_transform(orig, screen_cnt.reshape(4, 2) * ratio)
        return warped, True

    return orig, False


def apply_scan_filter(image):
    """Converts image to crisp black-and-white document scan look."""
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    scanned = cv2.adaptiveThreshold(
        gray, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, 15, 8
    )
    return cv2.cvtColor(scanned, cv2.COLOR_GRAY2BGR)


def decode_base64_image(data_url):
    encoded = data_url.split(",")[-1]
    img_bytes = base64.b64decode(encoded)
    npimg = np.frombuffer(img_bytes, np.uint8)
    return cv2.imdecode(npimg, cv2.IMREAD_COLOR)


def encode_base64_image(img):
    _, buffer = cv2.imencode(".jpg", img)
    encoded = base64.b64encode(buffer).decode("utf-8")
    return f"data:image/jpeg;base64,{encoded}"


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/api/auto-crop", methods=["POST"])
def api_auto_crop():
    if "image" not in request.files:
        return jsonify({"error": "No image uploaded"}), 400

    file = request.files["image"]
    npimg = np.frombuffer(file.read(), np.uint8)
    img = cv2.imdecode(npimg, cv2.IMREAD_COLOR)

    cropped_img, detected = auto_crop_document(img)
    return jsonify({
        "cropped_image": encode_base64_image(cropped_img),
        "auto_detected": detected
    })


@app.route("/api/transform-image", methods=["POST"])
def api_transform_image():
    """Rotates or applies B&W scan filter to the current document image."""
    data = request.json
    img = decode_base64_image(data.get("image", ""))
    action = data.get("action")

    if action == "rotate_right":
        img = cv2.rotate(img, cv2.ROTATE_90_CLOCKWISE)
    elif action == "scan_filter":
        img = apply_scan_filter(img)

    return jsonify({"image": encode_base64_image(img)})


@app.route("/api/process-ocr", methods=["POST"])
def api_process_ocr():
    """Uses Gemini 3.5 Flash-Lite multimodal vision to extract OCR text and categorize into headings."""
    data = request.json
    image_data = data.get("image", "").split(",")[-1]
    headings = data.get("headings", ["Summary", "Key Details", "Dates & Numbers"])

    if not image_data:
        return jsonify({"error": "Missing image data"}), 400

    try:
        img_bytes = base64.b64decode(image_data)
        pil_img = Image.open(io.BytesIO(img_bytes))

        prompt = (
            f"You are an expert OCR and document structuring assistant. "
            f"Read all visible text from this cropped document image accurately. "
            f"Return a valid JSON object with exactly two keys:\n"
            f"1. \"raw_text\": a string containing all verbatim extracted text from the document.\n"
            f"2. \"categorized\": a JSON object with these exact keys: {json.dumps(headings)}. "
            f"Populate each heading with the relevant extracted information from the document. "
            f"If a heading has no matching information in the document, set its value to \"N/A\"."
        )

        response = client.models.generate_content(
            model="gemini-3.5-flash-lite",
            contents=[pil_img, prompt],
            config=types.GenerateContentConfig(
                response_mime_type="application/json"
            )
        )

        result = json.loads(response.text)
        return jsonify({
            "raw_text": result.get("raw_text", ""),
            "categorized": result.get("categorized", {h: "N/A" for h in headings})
        })

    except Exception as e:
        print(f"Gemini OCR Error: {e}")
        return jsonify({"error": f"Gemini OCR failed: {str(e)}"}), 500


@app.route("/api/export", methods=["POST"])
def api_export():
    """Exports categorized data as TXT, JSON, or CSV."""
    data = request.json
    fmt = data.get("format", "txt")
    categorized = data.get("categorized", {})

    if fmt == "json":
        return Response(
            json.dumps(categorized, indent=2),
            mimetype="application/json",
            headers={"Content-Disposition": "attachment;filename=categorized_document.json"}
        )

    if fmt == "csv":
        output = io.StringIO()
        writer = csv.writer(output)
        writer.writerow(["Heading", "Extracted Content"])
        for k, v in categorized.items():
            writer.writerow([k, v])
        return Response(
            output.getvalue(),
            mimetype="text/csv",
            headers={"Content-Disposition": "attachment;filename=categorized_document.csv"}
        )

    lines = [f"=== {k.upper()} ===\n{v}\n" for k, v in categorized.items()]
    return Response(
        "\n".join(lines),
        mimetype="text/plain",
        headers={"Content-Disposition": "attachment;filename=categorized_document.txt"}
    )


if __name__ == "__main__":
    app.run(debug=True, port=5000)
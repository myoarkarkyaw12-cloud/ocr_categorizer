const PRESETS = {
    general: ["Document Title / Type", "Key Dates & Numbers", "Main Body / Details", "Action Items / Notes"],
    invoice: ["Vendor / Merchant", "Invoice Number & Date", "Line Items", "Subtotal & Tax", "Total Amount Due"],
    resume: ["Candidate Name & Contact", "Professional Summary", "Work Experience", "Education", "Skills"],
    contract: ["Parties Involved", "Effective Date & Term", "Key Obligations & Clauses", "Payment Terms", "Signatures"],
    notes: ["Meeting / Topic Title", "Date & Attendees", "Key Discussion Points", "Action Items & Deadlines"]
};

let headings = [...PRESETS.general];
let cropper = null;
let originalImageDataUrl = null;
let autoCroppedDataUrl = null;
let activeImageDataUrl = null;
let isManualCropActive = false;

// --- 1. MENU BAR TAB NAVIGATION ---
function switchTab(tabId) {
    document.querySelectorAll(".nav-tab").forEach(btn => {
        btn.classList.toggle("active", btn.dataset.tab === tabId);
    });
    document.querySelectorAll(".tab-content").forEach(sec => {
        sec.classList.toggle("active", sec.id === tabId);
    });
}

document.querySelectorAll(".nav-tab").forEach(btn => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});

document.getElementById("goToCategorizeBtn").addEventListener("click", () => {
    finalizeCurrentImage();
    switchTab("tab-categorize");
});

// --- 2. IMAGE UPLOAD, AUTO-CROP, ROTATE & SCAN FILTER ---
const imageInput = document.getElementById("imageInput");
const previewImage = document.getElementById("previewImage");
const compareImage = document.getElementById("compareImage");
const cropStatus = document.getElementById("cropStatus");
const cropControls = document.getElementById("cropControls");

function updateActivePreview(dataUrl) {
    activeImageDataUrl = dataUrl;
    previewImage.src = dataUrl;
    compareImage.src = dataUrl;
    previewImage.style.display = "block";
    document.getElementById("emptyStageText").style.display = "none";
}

function finalizeCurrentImage() {
    if (isManualCropActive && cropper) {
        const cropped = cropper.getCroppedCanvas().toDataURL("image/jpeg", 0.95);
        cropper.destroy();
        cropper = null;
        isManualCropActive = false;
        document.getElementById("toggleManualCropBtn").textContent = "Manual Crop";
        updateActivePreview(cropped);
    }
}

imageInput.addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (ev) => { originalImageDataUrl = ev.target.result; };
    reader.readAsDataURL(file);

    cropStatus.textContent = "Detecting Document...";
    cropStatus.className = "badge";

    const formData = new FormData();
    formData.append("image", file);

    const res = await fetch("/api/auto-crop", { method: "POST", body: formData });
    const data = await res.json();

    if (cropper) {
        cropper.destroy();
        cropper = null;
        isManualCropActive = false;
    }

    autoCroppedDataUrl = data.cropped_image;
    updateActivePreview(autoCroppedDataUrl);
    cropControls.style.display = "flex";
    document.getElementById("extractBtn").disabled = false;
    document.getElementById("goToCategorizeBtn").disabled = false;

    if (data.auto_detected) {
        cropStatus.textContent = "Auto-Cropped & Perspective Corrected";
        cropStatus.className = "badge success";
    } else {
        cropStatus.textContent = "Full Frame (Use Manual Crop if needed)";
        cropStatus.className = "badge warn";
    }
});

document.getElementById("toggleManualCropBtn").addEventListener("click", () => {
    if (!isManualCropActive) {
        const sourceToCrop = originalImageDataUrl || activeImageDataUrl;
        if (!sourceToCrop) return;

        isManualCropActive = true;
        document.getElementById("toggleManualCropBtn").textContent = "Apply Manual Crop";

        previewImage.onload = () => {
            previewImage.onload = null;
            if (cropper) cropper.destroy();
            cropper = new Cropper(previewImage, {
                viewMode: 1,
                autoCropArea: 0.85,
                responsive: true,
                background: false
            });
        };
        previewImage.style.display = "block";
        previewImage.src = sourceToCrop;
    } else {
        finalizeCurrentImage();
        cropStatus.textContent = "Manual Crop Applied";
        cropStatus.className = "badge success";
    }
});

async function transformCurrentImage(action) {
    finalizeCurrentImage();
    if (!activeImageDataUrl) return;
    const res = await fetch("/api/transform-image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image: activeImageDataUrl, action })
    });
    const data = await res.json();
    updateActivePreview(data.image);
}

document.getElementById("rotateRightBtn").addEventListener("click", () => transformCurrentImage("rotate_right"));
document.getElementById("scanFilterBtn").addEventListener("click", () => transformCurrentImage("scan_filter"));
document.getElementById("resetOriginalBtn").addEventListener("click", () => {
    if (cropper) { cropper.destroy(); cropper = null; isManualCropActive = false; }
    updateActivePreview(autoCroppedDataUrl);
});

// --- 3. HEADINGS & DOCUMENT PRESETS ---
function renderHeadings() {
    const list = document.getElementById("headingsList");
    list.innerHTML = "";
    headings.forEach((h, idx) => {
        const tag = document.createElement("div");
        tag.className = "tag";
        tag.innerHTML = `<span>${h}</span> <button onclick="removeHeading(${idx})">&times;</button>`;
        list.appendChild(tag);
    });
}

window.removeHeading = (idx) => {
    headings.splice(idx, 1);
    renderHeadings();
};

document.getElementById("presetSelect").addEventListener("change", (e) => {
    headings = [...PRESETS[e.target.value]];
    renderHeadings();
});

document.getElementById("addHeadingBtn").addEventListener("click", () => {
    const input = document.getElementById("newHeadingInput");
    const val = input.value.trim();
    if (val && !headings.includes(val)) {
        headings.push(val);
        input.value = "";
        renderHeadings();
    }
});

// --- 4. OCR EXTRACTION & RAW COMPARE ---
document.getElementById("extractBtn").addEventListener("click", async () => {
    finalizeCurrentImage();
    if (!activeImageDataUrl) return;

    const loader = document.getElementById("loader");
    const extractBtn = document.getElementById("extractBtn");
    loader.style.display = "block";
    extractBtn.disabled = true;

    try {
        const res = await fetch("/api/process-ocr", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ image: activeImageDataUrl, headings })
        });
        const data = await res.json();

        if (!res.ok) {
            throw new Error(data.error || "Server returned an error.");
        }

        document.getElementById("rawTextOutput").value = data.raw_text;
        updateOcrStats(data.raw_text);
        renderCategorizedCards(data.categorized);
        document.getElementById("saveHistoryBtn").style.display = "inline-flex";
    } catch (err) {
        alert("OCR Error: " + err.message);
        console.error(err);
    } finally {
        loader.style.display = "none";
        extractBtn.disabled = false;
    }
});

function updateOcrStats(text) {
    const chars = text.length;
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    document.getElementById("ocrStats").textContent = `${words} Words | ${chars} Characters`;
}

document.getElementById("rawTextOutput").addEventListener("input", (e) => updateOcrStats(e.target.value));

function renderCategorizedCards(categorizedObj) {
    const container = document.getElementById("categorizedResults");
    container.innerHTML = "";
    Object.entries(categorizedObj).forEach(([heading, content]) => {
        const card = document.createElement("div");
        card.className = "category-card";
        card.innerHTML = `
            <label>${heading}</label>
            <textarea rows="4" data-heading="${heading}">${content}</textarea>
        `;
        container.appendChild(card);
    });
}

function getEditedCategorizedData() {
    const result = {};
    document.querySelectorAll("#categorizedResults textarea").forEach(ta => {
        result[ta.dataset.heading] = ta.value;
    });
    return result;
}

// --- 5. SCAN HISTORY (LOCALSTORAGE) ---
function loadHistory() {
    const history = JSON.parse(localStorage.getItem("ocrScanHistory") || "[]");
    document.getElementById("historyCount").textContent = history.length;
    const list = document.getElementById("historyList");

    if (!history.length) {
        list.innerHTML = `<p class="placeholder-text">No saved scans yet.</p>`;
        return;
    }

    list.innerHTML = "";
    history.forEach((item, idx) => {
        const firstVal = Object.values(item.categorized)[0] || "Untitled Document";
        const card = document.createElement("div");
        card.className = "glass-card";
        card.innerHTML = `
            <div>
                <h4>${firstVal.slice(0, 40)}</h4>
                <p>${item.timestamp} &bull; ${Object.keys(item.categorized).length} Headings</p>
            </div>
            <div style="display:flex; gap:8px;">
                <button class="btn glass-btn-primary" onclick="restoreHistory(${idx})">Load</button>
                <button class="btn glass-btn-danger" onclick="deleteHistory(${idx})">Delete</button>
            </div>
        `;
        list.appendChild(card);
    });
}

document.getElementById("saveHistoryBtn").addEventListener("click", () => {
    const categorized = getEditedCategorizedData();
    const history = JSON.parse(localStorage.getItem("ocrScanHistory") || "[]");
    history.unshift({
        timestamp: new Date().toLocaleString(),
        categorized,
        rawText: document.getElementById("rawTextOutput").value
    });
    localStorage.setItem("ocrScanHistory", JSON.stringify(history));
    loadHistory();
    alert("Saved to Scan History!");
});

window.restoreHistory = (idx) => {
    const history = JSON.parse(localStorage.getItem("ocrScanHistory") || "[]");
    const item = history[idx];
    if (!item) return;
    headings = Object.keys(item.categorized);
    renderHeadings();
    renderCategorizedCards(item.categorized);
    document.getElementById("rawTextOutput").value = item.rawText || "";
    updateOcrStats(item.rawText || "");
    switchTab("tab-categorize");
};

window.deleteHistory = (idx) => {
    const history = JSON.parse(localStorage.getItem("ocrScanHistory") || "[]");
    history.splice(idx, 1);
    localStorage.setItem("ocrScanHistory", JSON.stringify(history));
    loadHistory();
};

document.getElementById("clearHistoryBtn").addEventListener("click", () => {
    localStorage.removeItem("ocrScanHistory");
    loadHistory();
});

// --- 6. EXPORT & SHARE ---
window.exportDocument = async (format) => {
    const categorized = getEditedCategorizedData();
    if (!Object.keys(categorized).length) {
        alert("No categorized text to export yet. Extract a document first.");
        return;
    }

    const res = await fetch("/api/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format, categorized })
    });
    const blob = await res.blob();
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `categorized_document.${format}`;
    link.click();
};

document.getElementById("copyAllBtn").addEventListener("click", () => {
    const categorized = getEditedCategorizedData();
    const text = Object.entries(categorized)
        .map(([k, v]) => `=== ${k.toUpperCase()} ===\n${v}`)
        .join("\n\n");
    navigator.clipboard.writeText(text);
    alert("Copied all categorized sections to clipboard!");
});

renderHeadings();
loadHistory();
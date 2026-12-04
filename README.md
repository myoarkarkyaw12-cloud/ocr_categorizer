# DocuScan OCR Web App

A dark glassmorphic Python/Flask web application that auto-crops wide-angle document photos using OpenCV and extracts/categorizes text into custom topic headings using Gemini 3.5 Flash-Lite.

## Features
- **Auto-Crop & Perspective Correction:** Automatically detects and deskews document pages from wide-angle photos.
- **Image Enhancement:** Manual cropper, 90-degree rotation, and black-and-white scan filter.
- **AI OCR & Categorization:** Extracts verbatim text and organizes it into preset or custom headings.
- **Proofreading & History:** Side-by-side image/text comparison and local browser scan history.
- **Export:** Download structured results as `.txt`, `.json`, or `.csv`.

## Setup & Run
1. Install dependencies:
   ```bash
   pip install -r requirements.txt
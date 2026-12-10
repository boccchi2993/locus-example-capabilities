# PDF Text Extraction

Use `pypdf` to extract text from an uploaded PDF. Replace the example input
path with the user's file under `/mnt/upload`. Keep page markers so the user
can locate passages in the original. If no text is extracted, tell the user
the PDF may need OCR. For encrypted files, ask for an unlocked copy.

Save the result under `/mnt/download` and return it as a file card, for example
`[pdf-text.txt](sandbox:/mnt/download/pdf-text.txt)`.

```python
from pathlib import Path
from pypdf import PdfReader

source = Path("/mnt/upload/sample.pdf")
output = Path("/mnt/download/pdf-text.txt")
with source.open("rb") as input_file:
    reader = PdfReader(input_file)
    if reader.is_encrypted:
        raise ValueError("Please provide an unlocked copy of the PDF.")

    with output.open("w", encoding="utf-8") as text_file:
        for number, page in enumerate(reader.pages, start=1):
            text = (page.extract_text() or "").strip()
            text_file.write(f"--- Page {number} ---\n{text}\n\n")
```

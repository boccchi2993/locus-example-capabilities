# Word Documents

Use `python-docx` to turn the user's content into an editable Word document.
Adapt the example to the requested title, sections and tables. Save the file in
`/mnt/download` and return a file card, for example
`[status-report.docx](sandbox:/mnt/download/status-report.docx)`.

```python
from pathlib import Path
from docx import Document

output = Path("/mnt/download/status-report.docx")
document = Document()
document.add_heading("Project status", level=0)
document.add_paragraph("Weekly update for the delivery team.")
document.add_heading("Highlights", level=1)
document.add_paragraph("Pilot completed.", style="List Bullet")

table = document.add_table(rows=1, cols=2)
table.style = "Table Grid"
table.rows[0].cells[0].text = "Workstream"
table.rows[0].cells[1].text = "Status"
for workstream, status in [("Pilot", "Complete"), ("Rollout", "Planned")]:
    cells = table.add_row().cells
    cells[0].text = workstream
    cells[1].text = status

document.save(output)
```

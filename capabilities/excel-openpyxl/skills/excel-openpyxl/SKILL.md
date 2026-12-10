# Excel Workbooks

Use `openpyxl` to create an editable workbook from records. Adapt the columns,
rows and number formats to the task. Pass numeric values as numbers. If a text
value comes from an uploaded file or another untrusted source, set its cell's
`data_type` to `"s"` so Excel treats it as literal text. Use formulas only for
calculations you construct.

Save under `/mnt/download` and return the workbook as a file card, for example
`[inventory.xlsx](sandbox:/mnt/download/inventory.xlsx)`.

```python
from pathlib import Path
from openpyxl import Workbook
from openpyxl.styles import Font

records = [("Notebook", 12, 3.5), ("Pencil", 40, 0.75)]
output = Path("/mnt/download/inventory.xlsx")
workbook = Workbook()
sheet = workbook.active
sheet.title = "Inventory"
sheet.append(["Item", "Quantity", "Unit price", "Value"])

for row, (item, quantity, price) in enumerate(records, start=2):
    sheet.append([item, quantity, price, f"=B{row}*C{row}"])
    sheet.cell(row, 1).data_type = "s"
    sheet.cell(row, 3).number_format = "0.00"
    sheet.cell(row, 4).number_format = "0.00"

last_item_row = sheet.max_row
sheet.auto_filter.ref = f"A1:D{last_item_row}"
sheet.freeze_panes = "A2"
if records:
    sheet.append(["Total", None, None, f"=SUM(D2:D{last_item_row})"])
    sheet.cell(sheet.max_row, 4).number_format = "0.00"
for cell in sheet[1]:
    cell.font = Font(bold=True)
sheet.column_dimensions["A"].width = 24
sheet.column_dimensions["C"].width = 14
workbook.save(output)
```

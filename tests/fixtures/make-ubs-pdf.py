# Makes fixtures/ubs-joint-fake.pdf: a made-up UBS "Account transactions" PDF in the same layout as the real export
# (column positions measured from one), so the Joint account import can be tested without real data.
from reportlab.pdfgen import canvas
from reportlab.lib.colors import grey, black
import os
rows = [  # oldest first: date, booking, description (lines), detail, amount
 ('20.10.2026','20.10.2026',['Max Muster'],'e-banking credit',5000.00),
 ('22.10.2026','22.10.2026',['Erika Muster'],'e-banking credit',3000.00),
 ('25.10.2026','26.10.2026',['Kita Sonnenschein'],'KSO1 OBJECTION TO UBS WITHIN 30 DAYS; direct debit',-2000.00),
 ('26.10.2026','26.10.2026',['Helsana Versicherungen AG'],'e-banking payment order',-800.00),
 ('28.10.2026','29.10.2026',['Coop-1234 ZH Musterstr'],'11111481-0 01/29; Debit card payment',-50.40),
 ('29.10.2026','30.10.2026',['Migros M Musterdorf'],'22222563-0 03/28; Debit card payment',-120.10),
 ('30.10.2026','30.10.2026',['Max Muster'],'NESPRESSO CREDIT; Standing order',-55.00),
 ('31.10.2026','31.10.2026',['Erika Muster u/o Herr','Max Muster'],'TRANSFER; e-banking payment order',-1500.00),
 ('02.11.2026','03.11.2026',['Restaurant Blume'],'11111481-0 01/29; Debit card payment',-64.50),
 ('03.11.2026','04.11.2026',['Mystery Shop GmbH'],'22222563-0 03/28; Debit card payment',-19.90),
 ('21.11.2026','21.11.2026',['Max Muster'],'e-banking credit',5000.00),
 ('24.11.2026','25.11.2026',['Kita Sonnenschein'],'KSO1 OBJECTION TO UBS WITHIN 30 DAYS; direct debit',-2000.00),
]
bal = 1000.0; withbal = []
for r in rows: bal = round(bal + r[4], 2); withbal.append(r + (bal,))
def money(v): return '{:,.2f}'.format(v)
H = 841.9; out = os.path.join(os.path.dirname(__file__), 'ubs-joint-fake.pdf')
c = canvas.Canvas(out, pagesize=(595.3, H))
def top(y): return H - y
c.setFont('Helvetica', 8); c.drawString(370, top(60), 'UBS Switzerland AG'); c.drawString(370, top(70), 'PO Box, CH-8098 Zurich')
c.setFont('Helvetica-Bold', 9); c.drawString(56.76, top(200), 'UBS Personal Account'); c.drawRightString(541.5, top(200), 'CHF ' + money(bal))
c.setFont('Helvetica-Bold', 14); c.drawString(56.76, top(300), 'Account transactions')
c.setFont('Helvetica', 7.5); c.drawString(56.76, top(330), 'PDF export is limited to 500 account transactions.')
c.setFont('Helvetica-Bold', 7.5)
c.drawString(56.76, top(385), 'Trade date'); c.drawString(56.76, top(395), 'Booking date'); c.drawString(127.56, top(395), 'Description')
c.drawRightString(334.6, top(395), 'Debit'); c.drawRightString(396.9, top(395), 'Credit'); c.drawString(417, top(395), 'Value date'); c.drawRightString(541.5, top(395), 'Balance')
c.setFont('Helvetica', 7.5); c.drawString(127.56, top(415), 'Closing balance'); c.drawRightString(541.4, top(415), money(bal))
y = 438; page = [1]
def footer():
    c.setFillColor(black); c.setFont('Helvetica', 7.5); c.drawString(170, top(820), 'Displayed in Assets online on 03.12.2026 17.35.12 CET'); c.drawRightString(541.4, top(820), 'Page %d/2' % page[0])
for d, b, desc, det, amt, bl in reversed(withbal):
    if y > 760:   # next page, like the real export
        footer(); c.showPage(); page[0] += 1; c.setFont('Helvetica', 8); c.drawString(370, top(60), 'UBS Switzerland AG'); c.setFont('Helvetica', 7.5); y = 140
    c.setFillColor(black); c.drawString(56.76, top(y), d); c.drawString(127.56, top(y), desc[0])
    c.drawRightString(334.5 if amt < 0 else 396.9, top(y), money(amt)); c.drawString(417, top(y), b); c.drawRightString(541.4, top(y), money(bl))
    y += 10.8; c.drawString(56.76, top(y), b)
    if len(desc) > 1: c.drawString(127.56, top(y), desc[1])
    y += 13; c.setFillColor(grey); c.drawString(127.56, top(y), det); y += 22
c.setFillColor(black); c.drawString(127.56, top(y), 'Opening balance'); c.drawRightString(541.4, top(y), money(1000))
footer()
c.save(); print(out, bal)

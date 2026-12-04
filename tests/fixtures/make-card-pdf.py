# Makes fixtures/ubs-card-fake.pdf: a made-up UBS credit card billing statement in the same layout as the real one
# (summary page, then the detail pages with amounts carried forward), so the card import can be tested without real data.
from reportlab.pdfgen import canvas
import os
lines = [  # booking, description, currency, original amount, CHF, category, purchase date
 ('12.09.2026', 'Coop-1234 Musterdorf', '', 0, 120.00, 'Grocery stores', '11.09.2026'),
 ('15.09.2026', 'EXAMPLE SOFTWARE DUBLIN IRL', 'USD', 50.00, 43.30, 'Computer software stores', '14.09.2026'),
 ('16.09.2026', 'EXAMPLE APPS DUBLIN IRL', '', 0, 20.00, 'Digital goods - software applications', '15.09.2026'),
 ('16.09.2026', '1.75% CHF surcharge abroad', '', 0, 0.35, '', '15.09.2026'),
 ('20.09.2026', 'TWINT * Sent to A.B. 079***0000', '', 0, 30.00, 'Banks - merchandise and services', '20.09.2026'),
 ('25.09.2026', 'Trattoria Esempio Como ITA', 'EUR', 100.00, 96.35, 'Restaurants, Bars', '24.09.2026'),
 ('01.10.2026', 'Hobby Shop Muster', '', 0, 1190.00, 'Games and hobby stores', '30.09.2026'),
]
total = round(sum(l[4] for l in lines), 2)
def money(v): return '{:,.2f}'.format(v).replace(',', "'")
H = 841.9; out = os.path.join(os.path.dirname(__file__), 'ubs-card-fake.pdf')
c = canvas.Canvas(out, pagesize=(595.3, H))
def T(y): return H - y
def head(page, n):
    c.setFont('Helvetica', 8)
    for i, s in enumerate(['UBS Switzerland AG', 'Flughofstrasse 35', 'P.O. Box', '8152 Glattbrugg']): c.drawString(370, T(50 + i * 10), s)
    c.drawString(370, T(100), 'Questions and answers'); c.drawString(370, T(110), 'ubs.com/help')
    c.drawString(370, T(140), 'Date of invoice'); c.drawString(460, T(140), '11.10.2026')
    c.drawString(370, T(150), 'Page'); c.drawString(460, T(150), '%d of %d' % (page, n))
    c.drawString(56, T(150), 'Card account 0000 0000 0000 0000')
c.setFont('Helvetica', 8); head(1, 3)
c.setFont('Helvetica-Bold', 12); c.drawString(56, T(220), 'Billing statement CHF')
c.setFont('Helvetica', 8); c.drawString(56, T(240), 'Booking date'); c.drawString(125, T(240), 'Detail'); c.drawRightString(541, T(240), 'Amount CHF')
c.drawString(56, T(255), '12.09.2026'); c.drawString(125, T(255), 'Amount of last statement'); c.drawRightString(541, T(255), money(800))
c.drawString(56, T(265), '28.09.2026'); c.drawString(125, T(265), 'Direct debit of 27.09.2026'); c.drawRightString(541, T(265), '-' + money(800))
c.drawString(56, T(275), '11.10.2026'); c.drawString(125, T(275), 'Card total MAX MUSTER, UBS Visa Card Classic'); c.drawRightString(541, T(275), money(total))
c.drawString(56, T(285), '11.10.2026'); c.drawString(125, T(285), 'Statement amount'); c.drawRightString(541, T(285), money(total))
c.showPage()
def detail_page(page, rows, carry_in, last):
    head(page, 3); c.setFont('Helvetica', 8); y = 200
    if page == 2: c.setFont('Helvetica-Bold', 12); c.drawString(56, T(y), 'Detail statement'); y += 18; c.setFont('Helvetica', 8)
    c.drawString(56, T(y), 'Booking date'); c.drawString(125, T(y), 'Detail'); c.drawRightString(541, T(y), 'Amount CHF'); y += 14
    if page == 2: c.drawString(125, T(y), 'MAX MUSTER, UBS Visa Card Classic, 4000 00XX XXXX'); y += 10; c.drawString(125, T(y), '0000'); y += 14
    if carry_in is not None: c.drawString(125, T(y), 'Amount carried forward from page %d' % (page - 1)); c.drawRightString(541, T(y), money(carry_in)); y += 14
    run = carry_in or 0
    for b, d, cur, orig, chf, cat, pdte in rows:
        c.drawString(56, T(y), b); c.drawString(125, T(y), d)
        if cur: c.drawString(330, T(y), cur); c.drawRightString(420, T(y), money(orig))
        c.drawRightString(541, T(y), money(chf)); y += 10
        if cat: c.drawString(125, T(y), cat); y += 10
        c.drawString(125, T(y), pdte); y += 10
        if cur: c.drawString(125, T(y), 'Exchange rate 0.8660000000 of 14.09.2026'); y += 10; c.drawString(125, T(y), '1.75% processing fee'); y += 10
        run = round(run + chf, 2); y += 4
    if last: c.drawString(125, T(y), 'Card total'); c.drawRightString(541, T(y), money(run)); y += 20; c.drawString(56, T(y), 'Foreign currency conversion and surcharge for transactions abroad')
    else: c.drawString(125, T(y), 'Amount carried forward to page %d' % (page + 1)); c.drawRightString(541, T(y), money(run))
    c.showPage(); return run
r = detail_page(2, lines[:4], None, False); detail_page(3, lines[4:], r, True)
c.save(); print(out, total)

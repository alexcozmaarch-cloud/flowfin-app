#!/usr/bin/env python3
"""FlowFin · UBS statements → Drive inbox files.

Reads UBS account statements (monthly PDFs, or the CSV export from e-banking), checks every line against
the running balance, and writes one inbox file per account that the app picks up on its next opening
({"joint_rows": [...]} or {"personal_rows": [...]}). The app skips lines it already has (same date, amount
and balance), so sending a month twice is harmless.

No account numbers live in this file (the repo is public): pass them on the command line, e.g.
    python3 -I tools/statements.py --account joint=<number> --account personal=<number> \
        --account savings=<number> --out /tmp/inbox  file1.pdf file2.csv ...
The savings account is written as month-end balances ({"snapshots": ...}) for its Wealth account, not as rows:
transfers to and from it already show in the joint account's history.
A file whose account number matches none of them is reported and left out. Exit code 2 if any balance
check failed (the file is then left out too, so nothing wrong reaches the app).
Needs pdftotext (poppler-utils) for PDFs.
"""
import argparse, csv, io, json, os, re, subprocess, sys
from collections import defaultdict

NUM = r'-?\d{1,3}(?:[ \']\d{3})*\.\d{2}'

def num(s):
    return float(s.replace(' ', '').replace("'", ''))

def pdf_text(path):
    return subprocess.run(['pdftotext', '-layout', path, '-'], capture_output=True, text=True).stdout

# ── PDF: the monthly account statement ──
def parse_pdf(path):
    t = pdf_text(path)
    if 'Account transactions' in t and 'Displayed in Assets online' in t:
        return parse_export_pdf(t)
    if 'Billing statement' in t and 'Detail statement' in t:   # a credit card statement: its lines go to the personal account
        rows, problems = parse_card_text(t)
        return 'card', rows, problems
    acct = re.search(r'Account no\.\s+[\d-]*?(\d{6}\.\d{2})', t)
    rows, cur, hdr, skip = [], None, None, False
    opening = closing = None
    for l in t.split('\n'):
        if re.match(r'^Date\s+Information\s+Debits\s+Credits', l):
            hdr = {'deb': l.index('Debits') + 6, 'cred': l.index('Credits') + 7}; skip = False; continue
        if hdr is None or skip:
            continue
        s = l.strip()
        if s.startswith('Form without signature') or 'Turnover total' in s:   # end of a page: skip its footer and the next page's header
            if cur: rows.append(cur); cur = None
            skip = True; continue
        m = re.match(r'^(\d\d)\.(\d\d)\.(\d\d) (.+)$', l)
        if m:
            rest = m.group(4)
            if rest.startswith('Opening balance'):
                opening = num(re.findall(NUM, rest)[-1]); continue
            if rest.startswith('Closing balance'):
                closing = num(re.findall(NUM, rest)[-1])
                if cur: rows.append(cur); cur = None
                continue
            nums = [(mm.group(0), mm.end() + len(l) - len(rest)) for mm in re.finditer(NUM, rest)]
            if len(nums) >= 2:
                if cur: rows.append(cur)
                amt_s, end = nums[0]
                a = num(amt_s); credit = abs(end - hdr['cred']) < abs(end - hdr['deb'])
                cur = {'date': '20%s-%s-%s' % (m.group(3), m.group(2), m.group(1)), 'type': rest[:rest.find(amt_s)].strip(),
                       'amount': a if credit else -a, 'balance': num(nums[-1][0]), 'lines': []}
                continue
        if cur is not None and s:
            cur['lines'].append(re.sub(r'\s{2,}', ' ', s))
    if cur: rows.append(cur)
    # the running balance: every line must follow from the one before; an overdrawn balance has no minus sign in the text
    problems, b = [], opening
    for r in rows:
        if b is not None and abs(round(b + r['amount'], 2) + r['balance']) < 0.011 and r['balance'] > 0:
            r['balance'] = -r['balance']
        if b is not None and abs(round(b + r['amount'], 2) - r['balance']) > 0.01:
            problems.append('%s %s %.2f: %.2f + %.2f ≠ %.2f' % (r['date'], r['type'], r['amount'], b, r['amount'], r['balance']))
        b = r['balance']
    if closing is not None and b is not None and abs(b - closing) > 0.01:
        problems.append('closing %.2f ≠ last balance %.2f' % (closing, b))
    out = []
    for r in rows:
        L = [x for x in r['lines'] if not re.match(r'^(\d{4}X+\d{4}|TRANSFER$|ON \d\d\.|AMOUNT |RATE |CHARGES|TOTAL DEBIT|TWINT-ACC|\d+ times |QRR$|SI-|\d{10,}|E-BILL$|SALARZAHLUNG|[A-Z0-9]{4,5} OBJECTION|WITHIN 30 DAYS|UBS SWITZERLAND|INTERNE ABWICKLUNG)', x)]
        card = re.search(r'(\d{4})X+(\d{4})', ' '.join(r['lines']))
        out.append({'date': r['date'], 'booking_date': r['date'], 'description': (L[0] if L else r['type']).strip(),
                    'detail': '; '.join([r['type']] + r['lines'])[:300], 'amount': round(r['amount'], 2), 'balance': r['balance'],
                    'card': ('card ' + card.group(2)) if card else '',
                    'kind': 'card' if 'DEBIT CARD' in r['type'] else 'twint' if 'TWINT' in r['type'] else 'credit' if r['amount'] > 0 else 'other'})
    return (acct.group(1) if acct else ''), out, problems

def kind_of(d, amt):   # as kindOf() in jointacct.js
    return ('refund' if re.search(r'refund', d, re.I) else 'card' if re.search(r'debit card', d, re.I) else 'dd' if re.search(r'direct debit|lastschrift', d, re.I)
            else 'ebill' if re.search(r'e-?bill', d, re.I) else 'standing' if re.search(r'standing order|dauerauftrag', d, re.I)
            else 'order' if re.search(r'payment order|zahlungsauftrag', d, re.I) else 'credit' if amt > 0 else 'other')

# ── PDF: the "Account transactions" export from Assets online (newest first, up to 500 lines) ──
def parse_export_pdf(t):
    ib = re.search(r'IBAN (CH[\d ]+)', t)
    digits = re.sub(r'\D', '', ib.group(1))[-8:] if ib else ''
    no = digits[:6] + '.' + digits[6:] if len(digits) == 8 else ''
    MONEY = r'(?<!\S)-?\d{1,3}(?:,\d{3})*\.\d{2}(?!\S)'   # whole words only ("L.09450.10120 Parking" is a name)
    rows, cur, skip, closing, opening = [], None, False, None, None
    for l in t.split('\n'):
        s = l.strip()
        if 'Displayed in Assets online' in s:
            skip = True; continue
        if s.startswith('Closing balance'):
            closing = float(re.findall(MONEY, s)[-1].replace(',', '')); continue
        if s.startswith('Opening balance'):
            opening = float(re.findall(MONEY, s)[-1].replace(',', ''))
            if cur: rows.append(cur); cur = None
            break
        m = re.match(r'^(\d\d)\.(\d\d)\.(\d{4})(?:\s+(.*))?$', l.rstrip())
        if m and m.group(4) is None and cur is not None and not skip and not cur['booking_date']:
            cur['booking_date'] = '%s-%s-%s' % (m.group(3), m.group(2), m.group(1)); continue
        if m and m.group(4):
            nums = re.findall(MONEY, m.group(4))
            if len(nums) >= 2 and re.search(r'\d\d\.\d\d\.\d{4}', m.group(4)):
                if cur: rows.append(cur)
                desc = re.sub(r'\s{2,}', ' ', re.split(r'\s{2,}' + MONEY, m.group(4))[0].strip())
                a = float(nums[0].replace(',', ''))
                cur = {'date': '%s-%s-%s' % (m.group(3), m.group(2), m.group(1)), 'booking_date': '', 'name': [desc],
                       'amount': a, 'balance': float(nums[-1].replace(',', '')), 'lines': []}
                skip = False; continue
            if cur is not None and not skip:
                if not cur['booking_date']:
                    cur['booking_date'] = '%s-%s-%s' % (m.group(3), m.group(2), m.group(1))
                if m.group(4).strip(): cur['name'].append(m.group(4).strip())
                continue
        if cur is not None and not skip and s:
            cur['lines'].append(re.sub(r'\s{2,}', ' ', s))
    if cur: rows.append(cur)
    problems = []
    for a, b in zip(rows, rows[1:]):
        if abs(round(a['balance'] - a['amount'], 2) - b['balance']) > 0.01 and a['date'] != b['date']:   # same-day lines can be listed in any order
            problems.append('%s %.2f: %.2f − %.2f ≠ %.2f' % (a['date'], a['amount'], a['balance'], a['amount'], b['balance']))
    if rows and opening is not None and closing is not None and abs(round(opening + sum(r['amount'] for r in rows), 2) - closing) > 0.01:
        problems.append('opening + all lines ≠ closing')
    if rows and closing is not None and abs(rows[0]['balance'] - closing) > 0.01: problems.append('closing balance')
    out = []
    for r in rows:
        detail = re.sub(r';\s*;', ';', '; '.join(r['lines']))
        card = re.search(r'(\d{6,10}-\d)\s+\d\d/\d\d', detail)
        out.append({'date': r['date'], 'booking_date': r['booking_date'] or r['date'], 'description': ' '.join(r['name']).strip(),
                    'detail': detail[:300], 'amount': round(r['amount'], 2), 'balance': r['balance'],
                    'card': card.group(1) if card else '', 'kind': kind_of(detail, r['amount'])})
    return no, out, problems

# ── PDF: the UBS credit card billing statement (UBS Card Center) ──
# Purchases are written as personal-account lines of kind 'ccard' (no balance); the app then treats the card bill paid from
# the account as a move, so nothing counts twice. Checked against the statement's card total.
def parse_card_text(text):
    inv = re.search(r'Date of invoice\s+(\d\d)\.(\d\d)\.(\d{4})', text)
    if not inv: return [], ['no invoice date']
    inv = '%s-%s-%s' % (inv.group(3), inv.group(2), inv.group(1))
    AMT = r"-?\d{1,3}(?:'\d{3})*\.\d{2}"
    out, cur, total, on = [], None, None, False
    for l in text.split('\n'):
        s = re.sub(r'\s{2,}', ' ', l.strip())
        if s.startswith('Detail statement'): on = True; continue
        if not on or not s: continue
        m = re.match(r'^Card total (' + AMT + ')$', s)
        if m: total = num(m.group(1)); cur = None; continue
        if re.search(r'Amount carried forward|^Booking date|UBS Switzerland|Flughofstrasse|P\.O\. Box|Glattbrugg|^Tel\.|Questions and answers|ubs\.com/help|Date of invoice|Card account|^Page \d|X{4}|^\d{4}$|^Foreign currency conversion', s):
            if 'Foreign currency conversion' in s: on = False
            continue
        m = re.match(r'^(\d\d)\.(\d\d)\.(\d{4}) (.+?) (' + AMT + ')$', s)
        if m:
            chf, desc = num(m.group(5)), m.group(4).strip()
            if re.search(r'surcharge abroad|processing fee', desc, re.I) and cur:
                cur['fee'] = round(cur.get('fee', 0) + chf, 2); cur['amount'] = round(cur['amount'] - chf, 2); continue
            fx = re.search(r' ([A-Z]{3}) (' + AMT + ')$', desc)
            if fx: desc = desc[:fx.start()].strip()
            cur = {'date': '', 'booking_date': '%s-%s-%s' % (m.group(3), m.group(2), m.group(1)), 'description': desc, 'amount': -chf,
                   'cat': '', 'fx': (fx.group(1) + ' ' + fx.group(2)) if fx else '', 'fee': 0}
            out.append(cur); continue
        if cur is None: continue
        d = re.match(r'^(\d\d)\.(\d\d)\.(\d{4})$', s)
        if d and not cur['date']: cur['date'] = '%s-%s-%s' % (d.group(3), d.group(2), d.group(1)); continue
        if re.match(r'^(Exchange rate|[\d.]+% processing fee)', s): continue
        if not cur['cat']: cur['cat'] = s
    problems = []
    got = round(-sum(r['amount'] for r in out), 2)
    if total is None: problems.append('no card total found')
    elif abs(got - total) > 0.01: problems.append('lines add up to %.2f, the statement says %.2f' % (got, total))
    rows, seen = [], {}
    for r in out:
        detail = '; '.join(x for x in ['Visa statement ' + inv, r['cat'], r['fx'], ('fee %.2f' % r['fee']) if r['fee'] else ''] if x)
        k = (r['date'], r['description'], r['amount']); seen[k] = seen.get(k, 0) + 1
        if seen[k] > 1: detail += '; #%d' % seen[k]
        rows.append({'date': r['date'] or r['booking_date'], 'booking_date': r['booking_date'], 'description': r['description'], 'detail': detail,
                     'amount': r['amount'], 'balance': '', 'card': 'visa', 'kind': 'ccard'})
    return rows, problems

# ── CSV: the e-banking export ──
def parse_csv(path):
    raw = open(path, encoding='utf-8-sig', errors='replace').read()
    acct = re.search(r'Account number:;[\d ]*?(\d{6}\.\d{2})', raw)
    lines = raw.split('\n'); start = next((i for i, l in enumerate(lines) if l.startswith('Trade date;')), None)
    if start is None: return (acct.group(1) if acct else ''), [], ['no transaction table found']
    rd = list(csv.reader(io.StringIO('\n'.join(lines[start:])), delimiter=';'))
    head, out = rd[0], []
    ix = {k: head.index(k) for k in head if k}
    for r in rd[1:]:
        if len(r) < len(ix) - 1 or not r[ix['Trade date']].strip(): continue
        g = lambda k: (r[ix[k]] if ix.get(k) is not None and ix[k] < len(r) else '').strip()
        deb, cre, ind = g('Debit'), g('Credit'), g('Individual amount')
        amt = float(deb or 0) + float(cre or 0) if (deb or cre) else float(ind or 0)
        # the same fields as the app's own CSV import (jointacct.js parseCsv + finish), so its rules match either way
        name = re.sub(r'\s{2,}', ' ', g('Description1').split(';')[0]).strip()
        detail = re.sub(r'\s{2,}', ' ', '; '.join(x for x in [g('Description2'), g('Description3'), g('Footnotes')] if x)).strip()
        detail = re.sub(r';?\s*Transaction no\. \S+', '', detail).strip(' ;')
        card = re.search(r'(\d{6,10}-\d)\s+\d\d/\d\d', detail)
        out.append({'date': g('Trade date'), 'booking_date': g('Booking date'), 'description': name,
                    'detail': detail, 'amount': -abs(float(deb)) if deb and float(deb) else (abs(float(cre)) if cre and float(cre) else round(amt, 2)),
                    'balance': float(g('Balance')) if g('Balance') else '', 'card': card.group(1) if card else '', 'kind': kind_of(detail, amt)})
    # newest first in the export: each balance minus its amount is the next line's balance
    problems = []
    bal = [x for x in out if x['balance'] != '']
    for a, b in zip(bal, bal[1:]):
        if abs(round(a['balance'] - a['amount'], 2) - b['balance']) > 0.01 and a['date'] != b['date']:
            problems.append('%s %.2f: %.2f − %.2f ≠ %.2f' % (a['date'], a['amount'], a['balance'], a['amount'], b['balance']))
    return (acct.group(1) if acct else ''), out, problems

def month_ends(rows):
    """Balance at each finished month's end (months with no movement carry the last balance); the current month is left
    out because it hasn't ended. now = the latest balance, which helps the app find the right Wealth account."""
    import datetime
    if not rows: return None
    rows = sorted(reversed(rows), key=lambda r: r['date'])   # exports list newest first: reverse so a day's last line ends up last
    by_m = {}
    for r in rows: by_m[r['date'][:7]] = r['balance']   # last row of each month wins (sorted by date; same-day order as listed)
    y, m = map(int, rows[0]['date'][:7].split('-'))
    stop = datetime.date.today().strftime('%Y-%m')
    vals, bal = [], None
    while '%04d-%02d' % (y, m) < stop:
        k = '%04d-%02d' % (y, m)
        if k in by_m: bal = by_m[k]
        vals.append({'m': k, 'v': round(bal, 2)})
        m += 1
        if m > 12: y, m = y + 1, 1
    return {'label': 'joint savings', 're': 'sav|spar', 'src': 'UBS export', 'now': round(rows[-1]['balance'], 2), 'values': vals}

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--account', action='append', default=[], help='name=accountnumber, e.g. joint=123456.40')
    ap.add_argument('--out', required=True)
    ap.add_argument('files', nargs='+')
    a = ap.parse_args()
    accts = dict(x.split('=', 1)[::-1] for x in a.account)   # number → name
    accts['card'] = 'personal'   # the credit card is paid from your own account
    by, report, bad = defaultdict(list), [], False
    for f in a.files:
        kind = 'csv' if f.lower().endswith('.csv') else 'pdf'
        no, rows, problems = (parse_csv if kind == 'csv' else parse_pdf)(f)
        name = accts.get(no)
        if problems: bad = True
        report.append({'file': os.path.basename(f), 'account': name or ('unknown ' + no if no else 'unknown'), 'lines': len(rows),
                       'from': min((r['date'] for r in rows), default=''), 'to': max((r['date'] for r in rows), default=''),
                       'balance_check': 'ok' if not problems else problems[:5], 'used': bool(name and not problems and rows)})
        if name and not problems: by[name] += rows
    os.makedirs(a.out, exist_ok=True)
    written = []
    if 'savings' in by:
        snap = month_ends(by.pop('savings'))
        if snap:
            p = os.path.join(a.out, 'savings_snapshots.json')
            json.dump({'v': 1, 'by': 'Claude', 'snapshots': snap}, open(p, 'w'), ensure_ascii=False)
            written.append({'account': 'savings', 'file': p, 'months': len(snap['values']), 'now': snap['now']})
    for name, rows in by.items():
        seen, uniq = set(), []
        for r in sorted(rows, key=lambda r: r['date'], reverse=True):
            k = (r['date'], r['amount'], r['balance'], r['detail'] if r.get('kind') == 'ccard' else '')
            if k in seen: continue
            seen.add(k); uniq.append(r)
        p = os.path.join(a.out, '%s_rows.json' % name)
        json.dump({'v': 1, 'by': 'Claude', '%s_rows' % name: uniq}, open(p, 'w'), ensure_ascii=False)
        written.append({'account': name, 'file': p, 'lines': len(uniq), 'from': uniq[-1]['date'], 'to': uniq[0]['date']})
    print(json.dumps({'files': report, 'written': written}, ensure_ascii=False, indent=1))
    sys.exit(2 if bad else 0)

if __name__ == '__main__':
    main()

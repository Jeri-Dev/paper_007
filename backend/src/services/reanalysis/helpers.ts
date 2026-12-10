// Scripts auxiliares del reanálisis, como texto (se escriben en la carpeta de trabajo y se ejecutan ahí).
//   PREPARE_PY: convierte cada tabla entregada (CSV/TSV, hojas de XLSX/XLS) en un CSV limpio con la fila de
//               cabecera detectada y escribe un resumen por columna (tipo, valores, niveles) en JSON.
//   EXPORT_R:   exporta a CSV los data.frame/matrices de un .rda/.RData/.rds (luego PREPARE_PY los resume).
// Ojo: son String.raw; no pueden contener comillas invertidas ni "${".

export const PREPARE_PY = String.raw`
import csv, json, math, os, re, sys
from collections import Counter

MAX_LEVELS = 30
MAX_TRACKED = 2000
MAX_COLUMNS = 80

def text(v):
    if v is None:
        return ''
    if isinstance(v, float):
        if math.isnan(v):
            return ''
        if v.is_integer() and abs(v) < 1e15:
            return str(int(v))
        return repr(v)
    return str(v).strip()

NUM = re.compile(r'^[-+]?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d+)?$')
def as_number(s):
    t = s.replace(',', '') if re.match(r'^[-+]?\d{1,3}(,\d{3})+(\.\d+)?$', s) else s
    if NUM.match(t):
        try:
            return float(t)
        except ValueError:
            return None
    return None

def detect_header(rows):
    sample = rows[:80]
    width = max((sum(1 for c in r if c != '') for r in sample), default=0)
    for i, r in enumerate(sample[:40]):
        filled = [c for c in r if c != '']
        if len(filled) < 2 or len(filled) < 0.6 * width:
            continue
        texty = sum(1 for c in filled if as_number(c) is None)
        if texty >= 0.6 * len(filled):
            return i
    return 0

def names_of(header):
    out, seen = [], Counter()
    for i, h in enumerate(header):
        name = re.sub(r'\s+', ' ', h).strip() or ('col_%d' % (i + 1))
        seen[name] += 1
        out.append(name if seen[name] == 1 else '%s_%d' % (name, seen[name]))
    return out

def summarize(names, rows):
    cols = []
    for j, name in enumerate(names[:MAX_COLUMNS]):
        values = [r[j] if j < len(r) else '' for r in rows]
        present = [v for v in values if v != '' and v.upper() not in ('NA', 'NAN', 'NULL', 'N/A')]
        nums = [x for x in (as_number(v) for v in present) if x is not None]
        col = {'name': name, 'non_missing': len(present), 'missing': len(values) - len(present)}
        if present and len(nums) >= 0.8 * len(present):
            col['type'] = 'numeric'
            nums.sort()
            col['min'] = nums[0]
            col['max'] = nums[-1]
            col['mean'] = sum(nums) / len(nums)
            col['median'] = nums[len(nums) // 2] if len(nums) % 2 else (nums[len(nums) // 2 - 1] + nums[len(nums) // 2]) / 2
            distinct = sorted(set(nums))
            if len(distinct) <= 12:
                col['levels'] = [[d, nums.count(d)] for d in distinct]
        else:
            col['type'] = 'text'
            counter = Counter()
            for v in present:
                if v in counter or len(counter) < MAX_TRACKED:
                    counter[v] += 1
            col['distinct'] = len(counter) if len(counter) < MAX_TRACKED else '>=%d' % MAX_TRACKED
            if len(counter) <= MAX_LEVELS:
                col['levels'] = [[k, n] for k, n in counter.most_common()]
            else:
                col['examples'] = [k[:80] for k, _ in counter.most_common(5)]
        cols.append(col)
    return cols

def table_rows(raw):
    rows = [[text(c) for c in r] for r in raw]
    if not rows:
        return None
    h = detect_header(rows)
    names = names_of(rows[h])
    data, notes, blank = [], [], 0
    for r in rows[h + 1:]:
        if all(c == '' for c in r):
            blank += 1
            continue
        if blank >= 2 or (data and sum(1 for c in r if c != '') == 1 and len(r[0]) > 40 and len(names) > 2):
            notes.append(' '.join(c for c in r if c)[:200])
            continue
        blank = 0
        data.append((r + [''] * len(names))[:len(names)])
    title = ' '.join(' '.join(c for c in r if c) for r in rows[:h])[:300]
    return h, names, data, notes[:3], title

def write_table(out_dir, base, sheet, source, result, extra=None):
    h, names, data, notes, title = result
    safe = re.sub(r'[^A-Za-z0-9_.-]+', '_', base + ('__' + sheet if sheet else ''))[:120]
    path = os.path.join(out_dir, safe + '.csv')
    with open(path, 'w', newline='', encoding='utf-8') as f:
        w = csv.writer(f)
        w.writerow(names)
        w.writerows(data)
    info = {'source': source, 'sheet': sheet, 'csv': os.path.relpath(path, os.path.dirname(out_dir)).replace(os.sep, '/'),
            'header_row': h + 1, 'title': title, 'rows': len(data), 'columns_total': len(names),
            'columns': summarize(names, data), 'notes': notes}
    if len(names) > MAX_COLUMNS:
        info['more_columns'] = names[MAX_COLUMNS:MAX_COLUMNS + 300]
    if extra:
        info.update(extra)
    return info

def read_delimited(path):
    with open(path, 'r', encoding='utf-8-sig', errors='replace', newline='') as f:
        head = f.read(65536)
        f.seek(0)
        delim = '\t' if path.lower().endswith('.tsv') or head.count('\t') > head.count(',') else (';' if head.count(';') > head.count(',') else ',')
        return list(csv.reader(f, delimiter=delim))

def main():
    files_dir, out_dir, manifest = sys.argv[1], sys.argv[2], sys.argv[3]
    items = json.load(open(manifest, encoding='utf-8'))
    os.makedirs(out_dir, exist_ok=True)
    tables, errors = [], []
    for item in items:
        rel, label = item['path'], item.get('label') or item['path']
        full = os.path.join(files_dir, rel)
        base = os.path.splitext(os.path.basename(rel))[0]
        try:
            low = rel.lower()
            if low.endswith(('.csv', '.tsv', '.txt')):
                r = table_rows(read_delimited(full))
                if r: tables.append(write_table(out_dir, base, None, label, r, item.get('extra')))
            elif low.endswith(('.xlsx', '.xlsm')):
                import openpyxl
                wb = openpyxl.load_workbook(full, read_only=True, data_only=True)
                for ws in wb.worksheets:
                    r = table_rows(ws.iter_rows(values_only=True))
                    if r and r[2]: tables.append(write_table(out_dir, base, ws.title, label, r))
            elif low.endswith('.xls'):
                import xlrd
                wb = xlrd.open_workbook(full)
                for ws in wb.sheets():
                    r = table_rows([ws.row_values(i) for i in range(ws.nrows)])
                    if r and r[2]: tables.append(write_table(out_dir, base, ws.name, label, r))
        except Exception as e:
            errors.append({'path': label, 'error': '%s: %s' % (type(e).__name__, str(e)[:300])})
    print(json.dumps({'tables': tables, 'errors': errors}))

main()
`

export const EXPORT_R = String.raw`
args <- commandArgs(trailingOnly = TRUE)
f <- args[1]; out <- args[2]
dir.create(out, showWarnings = FALSE, recursive = TRUE)
stem <- tools::file_path_sans_ext(basename(f))
env <- new.env()
if (grepl("\\.rds$", f, ignore.case = TRUE)) assign(stem, readRDS(f), envir = env) else load(f, envir = env)
export <- function(obj, name) {
  df <- NULL
  if (is.data.frame(obj) || is.matrix(obj)) {
    df <- as.data.frame(obj, stringsAsFactors = FALSE)
    rn <- rownames(obj)
    if (!is.null(rn) && !identical(rn, as.character(seq_len(nrow(df))))) df <- cbind(row_name = rn, df)
  } else if (is.atomic(obj) && !is.null(names(obj)) && length(obj) > 1) {
    df <- data.frame(name = names(obj), value = unname(obj), stringsAsFactors = FALSE)
  }
  if (is.null(df)) return(invisible(NULL))
  path <- file.path(out, paste0(stem, "__", gsub("[^A-Za-z0-9_.-]+", "_", name), ".csv"))
  write.csv(df, path, row.names = FALSE)
  cat(basename(path), "\t", name, "\t", paste(class(obj), collapse = "/"), "\n", sep = "")
}
for (nm in ls(env)) {
  obj <- get(nm, envir = env)
  if (is.list(obj) && !is.data.frame(obj)) {
    for (k in names(obj)) export(obj[[k]], paste0(nm, "$", k))
  } else export(obj, nm)
}
`

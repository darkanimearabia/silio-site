/* =====================================================================
   silio-xlsx.js — تصدير Excel القياسي (.xlsx) وحزمة ZIP الخماسية + قارئ ZIP المحلي في المتصفح
   • يعمل محلياً بالكامل بدون أي مكتبات CDN خارجية وببدون تحميل الصور في الذاكرة عند قراءة ZIP محلي.
   • لا يغيّر ملف ZIP الأصلي أبداً (قراءة فقط) ولا يُدرج أي إحصاءات عمّال.
   ===================================================================== */
(function () {
  'use strict';

  var enc = new TextEncoder();
  var dec = new TextDecoder();
  var MAX_CELL_CHARS = 32000;

  var CRC_TABLE = (function () {
    var t = new Uint32Array(256);
    for (var i = 0; i < 256; i++) {
      var c = i;
      for (var k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      t[i] = c >>> 0;
    }
    return t;
  })();

  function crc32(u8) {
    var c = 0xffffffff;
    for (var i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  function crc32Hex(n) {
    return (n >>> 0).toString(16).padStart(8, '0');
  }

  async function sha256Hex(u8) {
    if (!crypto || !crypto.subtle) return '';
    var buf = await crypto.subtle.digest('SHA-256', u8);
    return Array.from(new Uint8Array(buf)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }

  async function deflateMaybe(raw) {
    if (typeof CompressionStream === 'function') {
      try {
        var cs = new CompressionStream('deflate-raw');
        var st = new Blob([raw]).stream().pipeThrough(cs);
        var buf = await new Response(st).arrayBuffer();
        return { method: 8, bytes: new Uint8Array(buf) };
      } catch (e) { /* fallback STORE */ }
    }
    return { method: 0, bytes: raw };
  }

  async function inflateMaybe(method, raw) {
    if (method === 0) return raw.slice();
    if (method === 8 && typeof DecompressionStream === 'function') {
      var ds = new DecompressionStream('deflate-raw');
      var st = new Blob([raw]).stream().pipeThrough(ds);
      return new Uint8Array(await new Response(st).arrayBuffer());
    }
    throw new Error('المتصفح لا يدعم فك ضغط DEFLATE (طريقة ' + method + ')');
  }

  function dosDateTime(d) {
    var dt = d || new Date();
    var yr = Math.max(1980, Math.min(2107, dt.getFullYear()));
    var time = ((dt.getHours() & 0x1f) << 11) | ((dt.getMinutes() & 0x3f) << 5) | ((dt.getSeconds() >> 1) & 0x1f);
    var date = (((yr - 1980) & 0x7f) << 9) | (((dt.getMonth() + 1) & 0x0f) << 5) | (dt.getDate() & 0x1f);
    return { time: time, date: date };
  }

  async function packZip(files, now) {
    var dt = dosDateTime(now || new Date());
    var parts = [], cen = [], offset = 0;
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      var nameBytes = enc.encode(f.name);
      var raw = typeof f.data === 'string' ? enc.encode(f.data) : (f.data instanceof Uint8Array ? f.data : new Uint8Array(f.data));
      var crc = crc32(raw);
      var comp = f.storeOnly ? { method: 0, bytes: raw } : await deflateMaybe(raw);

      var lfh = new Uint8Array(30 + nameBytes.length);
      var ldv = new DataView(lfh.buffer);
      ldv.setUint32(0, 0x04034b50, true);
      ldv.setUint16(4, 20, true);
      ldv.setUint16(6, 0x0800, true);
      ldv.setUint16(8, comp.method, true);
      ldv.setUint16(10, dt.time, true);
      ldv.setUint16(12, dt.date, true);
      ldv.setUint32(14, crc, true);
      ldv.setUint32(18, comp.bytes.length, true);
      ldv.setUint32(22, raw.length, true);
      ldv.setUint16(26, nameBytes.length, true);
      lfh.set(nameBytes, 30);

      var cdh = new Uint8Array(46 + nameBytes.length);
      var cdv = new DataView(cdh.buffer);
      cdv.setUint32(0, 0x02014b50, true);
      cdv.setUint16(4, 20, true);
      cdv.setUint16(6, 20, true);
      cdv.setUint16(8, 0x0800, true);
      cdv.setUint16(10, comp.method, true);
      cdv.setUint16(12, dt.time, true);
      cdv.setUint16(14, dt.date, true);
      cdv.setUint32(16, crc, true);
      cdv.setUint32(20, comp.bytes.length, true);
      cdv.setUint32(24, raw.length, true);
      cdv.setUint16(28, nameBytes.length, true);
      cdv.setUint32(42, offset, true);
      cdh.set(nameBytes, 46);

      parts.push(lfh, comp.bytes);
      cen.push(cdh);
      offset += lfh.length + comp.bytes.length;
    }

    var cdSize = 0;
    for (var j = 0; j < cen.length; j++) cdSize += cen[j].length;
    var eocd = new Uint8Array(22);
    var edv = new DataView(eocd.buffer);
    edv.setUint32(0, 0x06054b50, true);
    edv.setUint16(8, files.length, true);
    edv.setUint16(10, files.length, true);
    edv.setUint32(12, cdSize, true);
    edv.setUint32(16, offset, true);

    var total = offset + cdSize + 22;
    var out = new Uint8Array(total);
    var pos = 0;
    for (var p = 0; p < parts.length; p++) { out.set(parts[p], pos); pos += parts[p].length; }
    for (var q = 0; q < cen.length; q++) { out.set(cen[q], pos); pos += cen[q].length; }
    out.set(eocd, pos);
    return out;
  }

  /* ---------- OOXML (.xlsx) Builder ---------- */
  function xmlEsc(v) {
    var s = String(v == null ? '' : v);
    if (s.length > MAX_CELL_CHARS) s = s.slice(0, MAX_CELL_CHARS) + '…';
    return s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function safeSheetName(raw, fallback) {
    var s = String(raw || fallback).replace(/[\[\]:*?\/\\']/g, ' ').trim().slice(0, 31);
    return s || fallback;
  }

  function colLetters(colZero) {
    var s = '', n = colZero + 1;
    while (n > 0) {
      var m = (n - 1) % 26;
      s = String.fromCharCode(65 + m) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }

  function buildStylesXml() {
    var fonts = [
      '<font><sz val="11"/><name val="Arial"/><family val="2"/></font>',
      '<font><b/><sz val="13"/><color rgb="FFFFFFFF"/><name val="Arial"/><family val="2"/></font>',
      '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Arial"/><family val="2"/></font>',
      '<font><b/><sz val="11"/><color rgb="FF1F3864"/><name val="Arial"/><family val="2"/></font>'
    ];
    var fills = [
      '<fill><patternFill patternType="none"/></fill>',
      '<fill><patternFill patternType="gray125"/></fill>',
      '<fill><patternFill patternType="solid"><fgColor rgb="FF1F3864"/><bgColor indexed="64"/></patternFill></fill>',
      '<fill><patternFill patternType="solid"><fgColor rgb="FF2F5597"/><bgColor indexed="64"/></patternFill></fill>',
      '<fill><patternFill patternType="solid"><fgColor rgb="FFF7F9FC"/><bgColor indexed="64"/></patternFill></fill>',
      '<fill><patternFill patternType="solid"><fgColor rgb="FFEAEFF7"/><bgColor indexed="64"/></patternFill></fill>'
    ];
    var borders = [
      '<border><left/><right/><top/><bottom/><diagonal/></border>',
      '<border><left style="thin"><color rgb="FFD5DCE6"/></left><right style="thin"><color rgb="FFD5DCE6"/></right><top style="thin"><color rgb="FFD5DCE6"/></top><bottom style="thin"><color rgb="FFD5DCE6"/></bottom><diagonal/></border>',
      '<border><left style="thin"><color rgb="FFB4C2D6"/></left><right style="thin"><color rgb="FFB4C2D6"/></right><top style="medium"><color rgb="FF1F3864"/></top><bottom style="medium"><color rgb="FF1F3864"/></bottom><diagonal/></border>'
    ];
    var xfs = [
      '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="right" vertical="center" readingOrder="2"/></xf>',
      '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" readingOrder="2"/></xf>',
      '<xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1" readingOrder="2"/></xf>',
      '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center" wrapText="1" readingOrder="2"/></xf>',
      '<xf numFmtId="0" fontId="0" fillId="4" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center" wrapText="1" readingOrder="2"/></xf>',
      '<xf numFmtId="3" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" readingOrder="2"/></xf>',
      '<xf numFmtId="3" fontId="0" fillId="4" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" readingOrder="2"/></xf>',
      '<xf numFmtId="0" fontId="3" fillId="5" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center" readingOrder="2"/></xf>',
      '<xf numFmtId="3" fontId="3" fillId="5" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" readingOrder="2"/></xf>'
    ];
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<fonts count="' + fonts.length + '">' + fonts.join('') + '</fonts>' +
      '<fills count="' + fills.length + '">' + fills.join('') + '</fills>' +
      '<borders count="' + borders.length + '">' + borders.join('') + '</borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="' + xfs.length + '">' + xfs.join('') + '</cellXfs>' +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
  }

  function buildWorksheetXml(sheet) {
    var numCols = new Set(sheet.numericCols || []);
    var colCount = Math.max(1, sheet.headers.length);
    var widths = [];
    for (var c = 0; c < colCount; c++) {
      widths[c] = Math.max(8, Math.min(48, (sheet.colWidths && sheet.colWidths[c]) || (String(sheet.headers[c] || '').length + 6)));
    }
    var rowIdx = 1, rowsXml = [], merges = [];

    function cellXml(r, cIdx, val, sIdx, forceNum) {
      var ref = colLetters(cIdx) + r;
      if ((forceNum || numCols.has(cIdx)) && typeof val === 'number' && isFinite(val)) {
        return '<c r="' + ref + '" s="' + sIdx + '"><v>' + val + '</v></c>';
      }
      var s = val == null ? '' : String(val);
      if (!s) return '<c r="' + ref + '" s="' + sIdx + '"/>';
      return '<c r="' + ref + '" s="' + sIdx + '" t="inlineStr"><is><t xml:space="preserve">' + xmlEsc(s) + '</t></is></c>';
    }

    if (sheet.title) {
      var tx = '<c r="A' + rowIdx + '" s="1" t="inlineStr"><is><t xml:space="preserve">' + xmlEsc(sheet.title) + '</t></is></c>';
      for (var cc = 1; cc < colCount; cc++) tx += '<c r="' + colLetters(cc) + rowIdx + '" s="1"/>';
      rowsXml.push('<row r="' + rowIdx + '" ht="26" customHeight="1">' + tx + '</row>');
      if (colCount > 1) merges.push('A' + rowIdx + ':' + colLetters(colCount - 1) + rowIdx);
      rowIdx++;
    }

    rowsXml.push('<row r="' + rowIdx + '" ht="22" customHeight="1">' + sheet.headers.map(function (h, i) {
      return '<c r="' + colLetters(i) + rowIdx + '" s="2" t="inlineStr"><is><t xml:space="preserve">' + xmlEsc(h) + '</t></is></c>';
    }).join('') + '</row>');
    rowIdx++;

    for (var ri = 0; ri < sheet.rows.length; ri++) {
      var r = sheet.rows[ri], alt = ri % 2 === 1, cx = '';
      for (var ci = 0; ci < colCount; ci++) {
        var val = r[ci], isNum = typeof val === 'number' && isFinite(val) && (numCols.size === 0 || numCols.has(ci));
        var stIdx = isNum ? (alt ? 6 : 5) : (alt ? 4 : 3);
        if (val != null && val !== '') widths[ci] = Math.max(widths[ci], Math.min(48, String(val).length + 4));
        cx += cellXml(rowIdx, ci, val, stIdx, isNum);
      }
      rowsXml.push('<row r="' + rowIdx + '">' + cx + '</row>');
      rowIdx++;
    }

    if (sheet.totalsRow) {
      var tcx = '';
      for (var ti = 0; ti < colCount; ti++) {
        var tv = sheet.totalsRow[ti], tNum = typeof tv === 'number' && isFinite(tv);
        tcx += cellXml(rowIdx, ti, tv, tNum ? 8 : 7, tNum);
      }
      rowsXml.push('<row r="' + rowIdx + '" ht="22" customHeight="1">' + tcx + '</row>');
      rowIdx++;
    }

    var lastRow = Math.max(1, rowIdx - 1);
    var colsXml = widths.map(function (w, i) { return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w.toFixed(1) + '" customWidth="1"/>'; }).join('');
    var mergeXml = merges.length ? '<mergeCells count="' + merges.length + '">' + merges.map(function (m) { return '<mergeCell ref="' + m + '"/>'; }).join('') + '</mergeCells>' : '';
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' +
      '<dimension ref="A1:' + colLetters(colCount - 1) + lastRow + '"/>' +
      '<sheetViews><sheetView rightToLeft="1" workbookViewId="0"/></sheetViews>' +
      '<sheetFormatPr defaultRowHeight="18"/><cols>' + colsXml + '</cols>' +
      '<sheetData>' + rowsXml.join('') + '</sheetData>' + mergeXml +
      '<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/>' +
      '<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>';
  }

  async function buildXlsxWorkbook(sheetsInput, now) {
    var used = new Set(), sheets = sheetsInput.map(function (s, idx) {
      var nm = safeSheetName(s.name, 'Sheet' + (idx + 1));
      if (used.has(nm)) nm = safeSheetName(nm.slice(0, 27) + '_' + (idx + 1), 'Sheet' + (idx + 1));
      used.add(nm);
      return Object.assign({}, s, { name: nm });
    });
    var X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    var overrides = sheets.map(function (_, i) {
      return '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>';
    }).join('');
    var contentTypes = X + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      overrides + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>';
    var rootRels = X + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>';
    var sheetNodes = sheets.map(function (s, i) { return '<sheet name="' + xmlEsc(s.name) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>'; }).join('');
    var workbook = X + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' + sheetNodes + '</sheets></workbook>';
    var wbRelsNodes = sheets.map(function (_, i) { return '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>'; }).join('');
    var wbRels = X + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + wbRelsNodes + '<Relationship Id="rId' + (sheets.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>';

    var entries = [
      { name: '[Content_Types].xml', data: contentTypes },
      { name: '_rels/.rels', data: rootRels },
      { name: 'xl/workbook.xml', data: workbook },
      { name: 'xl/_rels/workbook.xml.rels', data: wbRels },
      { name: 'xl/styles.xml', data: buildStylesXml() }
    ];
    sheets.forEach(function (s, i) {
      entries.push({ name: 'xl/worksheets/sheet' + (i + 1) + '.xml', data: buildWorksheetXml(s) });
    });
    return await packZip(entries, now);
  }

  /* ---------- تحويل بيانات سيليو إلى الملفات الخمسة ---------- */
  var SEASON_AR = { summer: 'صيفي', winter: 'شتوي' };
  var KIND_AR = { set: 'ترنج', shirt: 'تيشرت', pants: 'بنطلون', other: 'أخرى' };

  function rowQty(d) {
    if (!d || typeof d !== 'object') return 0;
    if (d.days && typeof d.days === 'object') {
      var t = 0; for (var k in d.days) t += Number(d.days[k]) || 0; return t;
    }
    return Number(d.q) || 0;
  }
  function arrReqSum(arr) {
    if (!Array.isArray(arr)) return 0;
    return arr.reduce(function (s, r) { return s + (Number(r && r.req) || 0); }, 0);
  }

  async function buildAllWorkbooks(tables, opts) {
    opts = opts || {};
    var now = opts.now || new Date();
    var sc = opts.scope || null;
    var scopeDesc = sc
      ? (sc.mode === 'year' ? 'السنة ' + sc.year : sc.mode === 'season' ? 'موسم ' + (SEASON_AR[sc.season] || sc.season) : (sc.from || '') + ' إلى ' + (sc.to || ''))
      : 'بيانات سيليو';

    var summaryRows = (tables && tables.summary) || [];
    var modelsRows = (tables && tables.models) || [];
    var logRows = (tables && tables.log) || [];
    var dailyRows = (tables && tables.daily) || [];
    var settingsRows = (tables && tables.settings) || [];

    var out = [];

    // 1) الملخص الشهري
    var sumQty = 0;
    var sumGrid = summaryRows.map(function (r) {
      var d = r.data || {}, q = rowQty(d); sumQty += q;
      return [SEASON_AR[r.season] || r.season, r.id, d.d || '', d.m || '', d.t || '', d.g || '', d.n != null ? d.n : '', d.c || '', q, d.s || (d.b ? 'مرحل' : 'يومي'), d.b || ''];
    });
    var b1 = await buildXlsxWorkbook([{
      name: 'الملخص الشهري',
      title: 'سيليو — الملخص الشهري (' + scopeDesc + ')',
      headers: ['الموسم', 'المعرف', 'التاريخ', 'رقم الموديل', 'نوع الموديل', 'القصة', 'رقم القصة', 'اللون', 'الكمية', 'الفترة/الحالة', 'دفعة الترحيل'],
      rows: sumGrid, numericCols: [8],
      totalsRow: ['الإجمالي', sumGrid.length + ' صف', '', '', '', '', '', '', sumQty, '', '']
    }], now);
    out.push({ target: 'summary', fileName: '01-summary.xlsx', title: 'الملخص الشهري', rowCount: sumGrid.length, bytes: b1, blob: new Blob([b1], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }) });

    // 2) الموديلات
    var sumA = 0, sumB = 0, modDet = [];
    var modGrid = modelsRows.map(function (r) {
      var d = r.data || {}, A = Array.isArray(d.A) ? d.A : [], B = Array.isArray(d.B) ? d.B : [];
      var qA = arrReqSum(A), qB = arrReqSum(B); sumA += qA; sumB += qB;
      var cyc = Array.isArray(d.cycles) ? d.cycles : [];
      var lastCyc = cyc.length ? (cyc[cyc.length - 1].start || '') + ' -> ' + (cyc[cyc.length - 1].end || 'مفتوحة') : '';
      var actImgs = d.img && typeof d.img === 'object' ? Object.values(d.img).filter(Boolean).length : 0;
      var oldImgs = Array.isArray(d.imgOld) ? d.imgOld.filter(Boolean).length : 0;
      A.forEach(function (x) { if (x && (x.color || x.req)) modDet.push([SEASON_AR[r.season] || r.season, d.code || r.id, 'A', x.color || '', Number(x.req) || 0]); });
      B.forEach(function (x) { if (x && (x.color || x.req)) modDet.push([SEASON_AR[r.season] || r.season, d.code || r.id, 'B', x.color || '', Number(x.req) || 0]); });
      return [SEASON_AR[r.season] || r.season, r.id, d.code || '', d.type || '', KIND_AR[d.kind] || d.kind || '', d.fabric || '', A.filter(function (x) { return x && x.color; }).length, qA, B.filter(function (x) { return x && x.color; }).length, qB, cyc.length, lastCyc, actImgs, oldImgs];
    });
    var b2 = await buildXlsxWorkbook([
      { name: 'الموديلات', title: 'سيليو — الموديلات (' + scopeDesc + ')', headers: ['الموسم', 'المعرف', 'كود الموديل', 'النوع', 'الفئة', 'الخامة', 'ألوان A', 'مطلوب A', 'ألوان B', 'مطلوب B', 'الدورات', 'آخر دورة', 'الصور الحالية', 'الصور القديمة'], rows: modGrid, numericCols: [6, 7, 8, 9, 10, 12, 13], totalsRow: ['الإجمالي', modGrid.length + ' موديل', '', '', '', '', '', sumA, '', sumB, '', '', '', ''] },
      { name: 'الألوان والكميات', title: 'تفاصيل الألوان والكميات المطلوبة', headers: ['الموسم', 'كود الموديل', 'القسم', 'اللون', 'المطلوب'], rows: modDet, numericCols: [4] }
    ], now);
    out.push({ target: 'models', fileName: '02-models.xlsx', title: 'الموديلات ودورات القص', rowCount: modGrid.length, bytes: b2, blob: new Blob([b2], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }) });

    // 3) سجل الترحيل
    var logItemCnt = 0, logQty = 0, logDet = [];
    var logGrid = logRows.map(function (r) {
      var d = r.data || {}, items = Array.isArray(d.rows) ? d.rows : [];
      var q = items.reduce(function (s, it) { return s + (Number(it && it.q) || 0); }, 0);
      logItemCnt += items.length; logQty += q;
      var codes = Array.from(new Set(items.map(function (it) { return it && it.m; }).filter(Boolean))).join('، ');
      items.forEach(function (it) { logDet.push([SEASON_AR[r.season] || r.season, d.batch || r.id, d.d || '', (it && it.m) || '', (it && it.t) || '', (it && it.g) || '', (it && it.c) || '', Number(it && it.q) || 0, (it && it.s) || '']); });
      return [SEASON_AR[r.season] || r.season, d.batch || r.id, d.d || '', Array.isArray(d.sids) ? d.sids.length : items.length, items.length, q, codes];
    });
    var b3 = await buildXlsxWorkbook([
      { name: 'سجل الترحيل', title: 'سيليو — سجل الترحيل (' + scopeDesc + ')', headers: ['الموسم', 'رقم الدفعة', 'تاريخ الترحيل', 'صفوف الملخص', 'صفوف اليومي', 'إجمالي الكمية', 'الموديلات'], rows: logGrid, numericCols: [3, 4, 5], totalsRow: ['الإجمالي', logGrid.length + ' دفعة', '', '', logItemCnt, logQty, ''] },
      { name: 'تفاصيل الترحيل', title: 'تفاصيل صفوف الدفعات المرحّلة', headers: ['الموسم', 'رقم الدفعة', 'التاريخ', 'رقم الموديل', 'النوع', 'القصة', 'اللون', 'الكمية', 'الفترة'], rows: logDet, numericCols: [7] }
    ], now);
    out.push({ target: 'log', fileName: '03-log.xlsx', title: 'سجل الترحيل', rowCount: logGrid.length, bytes: b3, blob: new Blob([b3], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }) });

    // 4) الإنتاج اليومي
    var dQty = 0, dGrid = [];
    dailyRows.forEach(function (r) {
      var d = r.data || {};
      if (Array.isArray(d.items) && d.items.length) {
        d.items.forEach(function (it) {
          var q = Number(it && it.q) || 0; dQty += q;
          dGrid.push([SEASON_AR[r.season] || r.season, r.id, d.d || '', (it && it.m) || '', (it && it.t) || '', (it && it.g) || '', (it && it.c) || '', q, (it && it.s) || '']);
        });
      } else {
        var q = Number(d.q) || 0; dQty += q;
        dGrid.push([SEASON_AR[r.season] || r.season, r.id, d.d || '', d.m || '', d.t || '', d.g || '', d.c || '', q, d.s || '']);
      }
    });
    var b4 = await buildXlsxWorkbook([{
      name: 'الإنتاج اليومي', title: 'سيليو — الإنتاج اليومي (' + scopeDesc + ')',
      headers: ['الموسم', 'المعرف', 'التاريخ', 'رقم الموديل', 'النوع', 'القصة', 'اللون', 'الكمية', 'الفترة'],
      rows: dGrid, numericCols: [7], totalsRow: ['الإجمالي', dGrid.length + ' سجل', '', '', '', '', '', dQty, '']
    }], now);
    out.push({ target: 'daily', fileName: '04-daily.xlsx', title: 'الإنتاج اليومي', rowCount: dGrid.length, bytes: b4, blob: new Blob([b4], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }) });

    // 5) الإجماليات والإعدادات
    var byS = {}, byM = {}, byT = {}, grand = 0;
    summaryRows.forEach(function (r) {
      var q = rowQty(r.data); grand += q;
      var se = SEASON_AR[r.season] || r.season; byS[se] = (byS[se] || 0) + q;
      var ds = String((r.data && r.data.d) || ''); var mo = /^\d{4}-\d{2}/.test(ds) ? ds.slice(0, 7) : 'غير مؤرخ'; byM[mo] = (byM[mo] || 0) + q;
      var ty = String((r.data && r.data.t) || 'غير محدد'); byT[ty] = (byT[ty] || 0) + q;
    });
    var totGrid = [
      ['ملخص السجلات', 'صفوف الملخص الشهري', summaryRows.length],
      ['ملخص السجلات', 'الموديلات', modelsRows.length],
      ['ملخص السجلات', 'دفعات سجل الترحيل', logRows.length],
      ['ملخص السجلات', 'سجلات الإنتاج اليومي', dailyRows.length],
      ['ملخص السجلات', 'سجلات الإعدادات', settingsRows.length]
    ];
    Object.keys(byS).forEach(function (k) { totGrid.push(['إجمالي حسب الموسم', k, byS[k]]); });
    Object.keys(byM).sort().forEach(function (k) { totGrid.push(['إجمالي حسب الشهر', k, byM[k]]); });
    Object.keys(byT).sort(function (a, b) { return byT[b] - byT[a]; }).forEach(function (k) { totGrid.push(['إجمالي حسب النوع', k, byT[k]]); });
    var cfgGrid = settingsRows.map(function (r) {
      var d = r.data || {}, imgs = (d.imgs && typeof d.imgs === 'object') ? d.imgs : {};
      var imgsMeta = Object.keys(imgs).map(function (k) {
        var s = String(imgs[k] || ''); return s.indexOf('data:image/') === 0 ? k + ' (صورة مضمنة ' + s.length + ' حرف)' : k + ' (' + s.slice(0, 60) + ')';
      }).join(' | ');
      var tc = d.prod && d.prod.targets && typeof d.prod.targets === 'object' ? Object.keys(d.prod.targets).length : 0;
      return [SEASON_AR[r.season] || r.season, r.id, Array.isArray(d.types) ? d.types.join('، ') : '', Array.isArray(d.sizes) ? d.sizes.join('، ') : '', Object.keys(imgs).length, imgsMeta, tc];
    });
    var b5 = await buildXlsxWorkbook([
      { name: 'الإجماليات', title: 'سيليو — الإجماليات والملخص العام (' + scopeDesc + ')', headers: ['التصنيف', 'البند', 'القيمة / الكمية'], rows: totGrid, numericCols: [2], totalsRow: ['الإجمالي الكلي لإنتاج الملخص', '', grand] },
      { name: 'الإعدادات', title: 'إعدادات المواسم وصور الأنواع', headers: ['الموسم', 'المعرف', 'الأنواع', 'المقاسات', 'عدد صور الأنواع', 'بيان صور الأنواع', 'أهداف الإنتاج'], rows: cfgGrid, numericCols: [4, 6] }
    ], now);
    out.push({ target: 'totals', fileName: '05-totals-settings.xlsx', title: 'الإجماليات والإعدادات', rowCount: totGrid.length, bytes: b5, blob: new Blob([b5], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }) });

    return out;
  }

  async function buildBundleZip(workbooks, now) {
    var zBytes = await packZip(workbooks.map(function (w) { return { name: w.fileName, data: w.bytes, storeOnly: true }; }), now);
    return new Blob([zBytes], { type: 'application/zip' });
  }

  /* ---------- قارئ ZIP المحلي في المتصفح (لقراءة data/*.json وmanifest فقط دون مسّ الصور) ---------- */
  async function readLocalBackupZip(arrayBuffer, fileName) {
    var bytes = new Uint8Array(arrayBuffer);
    if (bytes.length < 22) throw new Error('حجم الملف أصغر من ملف ZIP قياسي');
    var dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    var eocdPos = -1;
    var minSearch = Math.max(0, bytes.length - 65557);
    for (var i = bytes.length - 22; i >= minSearch; i--) {
      if (dv.getUint32(i, true) === 0x06054b50 && i + 22 + dv.getUint16(i + 20, true) === bytes.length) {
        eocdPos = i; break;
      }
    }
    if (eocdPos < 0) throw new Error('تعذّر إيجاد سجل EOCD — تأكد أنه ملف ZIP سليم');
    var totalEntries = dv.getUint16(eocdPos + 10, true);
    var cdSize = dv.getUint32(eocdPos + 12, true);
    var cdOffset = dv.getUint32(eocdPos + 16, true);
    if (cdOffset + cdSize !== eocdPos) throw new Error('تعارض حدود Central Directory داخل ZIP');

    var entries = new Map();
    var pos = cdOffset;
    for (var e = 0; e < totalEntries; e++) {
      if (pos + 46 > bytes.length || dv.getUint32(pos, true) !== 0x02014b50) throw new Error('فهرس Central Directory غير صالح');
      var method = dv.getUint16(pos + 10, true);
      var crc = dv.getUint32(pos + 16, true) >>> 0;
      var compSize = dv.getUint32(pos + 20, true);
      var uncompSize = dv.getUint32(pos + 24, true);
      var nl = dv.getUint16(pos + 28, true);
      var el = dv.getUint16(pos + 30, true);
      var cl = dv.getUint16(pos + 32, true);
      var off = dv.getUint32(pos + 42, true);
      var nm = dec.decode(bytes.subarray(pos + 46, pos + 46 + nl));
      pos += 46 + nl + el + cl;
      entries.set(nm, { name: nm, method: method, crc: crc, compSize: compSize, uncompSize: uncompSize, offset: off });
    }

    async function extractEntry(cd) {
      if (dv.getUint32(cd.offset, true) !== 0x04034b50) throw new Error('ترويسة محلية تالفة للملف: ' + cd.name);
      var lnl = dv.getUint16(cd.offset + 26, true), lel = dv.getUint16(cd.offset + 28, true);
      var start = cd.offset + 30 + lnl + lel;
      var comp = bytes.subarray(start, start + cd.compSize);
      var raw = await inflateMaybe(cd.method, comp);
      if (raw.length !== cd.uncompSize || (crc32(raw) >>> 0) !== cd.crc) {
        throw new Error('بصمة CRC32 أو الحجم لا تطابق للملف: ' + cd.name);
      }
      return raw;
    }

    var manCd = entries.get('manifest.json');
    if (!manCd) throw new Error('هذا الملف لا يحتوي على manifest.json الخاص بنسخ سيليو');
    var man = JSON.parse(dec.decode(await extractEntry(manCd)));
    if (man.format !== 'silio-zip-archive' || Number(man.version) !== 2) {
      throw new Error('صيغة أو إصدار ملف النسخة غير متوافق: ' + (man.format || '?'));
    }

    var tables = { summary: [], models: [], log: [], daily: [], settings: [] };
    var dfs = Array.isArray(man.dataFiles) ? man.dataFiles : [];
    for (var d = 0; d < dfs.length; d++) {
      var df = dfs[d];
      var cd = entries.get(df.zipPath);
      if (!cd) throw new Error('ملف بيانات مفقود داخل ZIP: ' + df.zipPath);
      var raw = await extractEntry(cd);
      if (df.sha256) {
        var sha = await sha256Hex(raw);
        if (sha && sha !== String(df.sha256).toLowerCase()) throw new Error('بصمة SHA256 لا تطابق للملف: ' + df.zipPath);
      }
      var rows = JSON.parse(dec.decode(raw));
      if (tables[df.tbl] && Array.isArray(rows)) {
        for (var r = 0; r < rows.length; r++) tables[df.tbl].push({ tbl: df.tbl, season: rows[r].season, id: rows[r].id, data: rows[r].data });
      }
    }

    return {
      ok: true,
      sourceType: 'local-zip',
      name: fileName || 'local-backup.zip',
      scope: man.scope || null,
      manifest: man,
      tables: tables,
      counts: {
        summary: tables.summary.length,
        models: tables.models.length,
        log: tables.log.length,
        daily: tables.daily.length,
        settings: tables.settings.length
      }
    };
  }

  function downloadBlob(blob, fileName) {
    var u = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = u;
    a.download = String(fileName || 'download.bin').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_');
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(u); a.remove(); }, 1500);
  }

  function b64ToUint8(b64) {
    var bin = atob(String(b64 || ''));
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  window.SILIO_XLSX = {
    crc32: crc32,
    crc32Hex: crc32Hex,
    buildXlsxWorkbook: buildXlsxWorkbook,
    buildAllWorkbooks: buildAllWorkbooks,
    buildBundleZip: buildBundleZip,
    readLocalBackupZip: readLocalBackupZip,
    downloadBlob: downloadBlob,
    b64ToUint8: b64ToUint8
  };
})();

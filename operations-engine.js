/**
 * محرك قواعد وحسابات مشروع «تشغيل الإسبانية» — نسخة تجريبية أولى مستقلة.
 * - يعمل في المتصفح (window.SpanishOpsEngine) وفي Node.js للاختبار التلقائي.
 * - لا يفترض معادلات غير معتمدة ولا يحذف السجلات الأصلية أو التكرارات.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.SpanishOpsEngine = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var AR_DIGITS_MAP = {
    '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
    '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
    '٫': '.'
  };

  function toWesternDigits(str) {
    return String(str == null ? '' : str).replace(/[٠-٩٫]/g, function (ch) {
      return AR_DIGITS_MAP[ch] != null ? AR_DIGITS_MAP[ch] : ch;
    });
  }

  function cleanSpaces(str) {
    return String(str == null ? '' : str)
      .replace(/[\u200E\u200F\u202A-\u202E]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function cleanSlashSpacing(str) {
    return cleanSpaces(str).replace(/\s*\/\s*/g, '/');
  }

  /**
   * تطبيع رقم الموديل للمطابقة المباشرة الموثوقة بين سجلات سحب السيستم وبطاقات الباكينج:
   * - يحوّل الأرقام العربية إلى غربية، ويزيل المسافات وعلامات الاتجاه وبادئات «موديل / # / م:».
   * - يزيل الكسر الصفري الناتج عن تصدير Excel الرقمي مثل "1028.0" -> "1028".
   */
  function normalizeModelNumber(raw) {
    var s = cleanSpaces(toWesternDigits(raw));
    if (!s) return '';
    s = s.replace(/^(?:رقم\s*الموديل|الموديل|موديل|كود\s*الموديل|م)\s*[:：\-]?\s*/i, '');
    s = s.replace(/^[#№]+\s*/, '');
    s = cleanSpaces(s);
    if (/^\d+\.0+$/.test(s)) {
      s = s.replace(/\.0+$/, '');
    }
    return s;
  }

  /**
   * استخراج رقم الموديل الفعلي من سجل «سحب السيستم»:
   * الأولوية المطلقة لحقل الرقم المختصر shortCode، والرجوع لحقول رقم الموديل البديلة فقط إذا خلا shortCode.
   */
  function extractRecordModelNumber(record) {
    if (!record) return '';
    var direct = normalizeModelNumber(record.shortCode);
    if (direct) return direct;
    var alt = normalizeModelNumber(record.modelNumber || record.modelCode || record.modelNo || record.runNumber);
    if (alt) return alt;
    var noteStr = cleanSpaces(toWesternDigits(record.notesRaw || ''));
    if (noteStr) {
      var m = noteStr.match(/م\s*[:：]?\s*\(\s*([A-Za-z0-9\-]+)\s*\)/);
      if (m && m[1]) return normalizeModelNumber(m[1]);
    }
    return '';
  }

  /**
   * استخراج رقم الموديل المطابق من بطاقة الباكينج (الرقم المختصر shortCode أولًا، ثم runNumber إن خلا).
   */
  function getCardModelNumber(card) {
    if (!card) return '';
    return normalizeModelNumber(card.shortCode) || normalizeModelNumber(card.runNumber);
  }

  function safeNum(v) {
    if (v == null || v === '') return 0;
    var n = typeof v === 'number' ? v : Number(cleanSpaces(toWesternDigits(v)));
    return Number.isFinite(n) ? n : 0;
  }

  function parseCardRatio(raw) {
    if (raw == null) return null;
    var s = cleanSpaces(toWesternDigits(raw));
    if (!s) return null;
    var n = Number(s);
    return (Number.isFinite(n) && n > 0) ? n : null;
  }

  /**
   * توحيد الاختلافات الإملائية العربية العامة (مثل كابشتو/كابيتشو/كابتشو، تيشيرت/تيشرت، الألف والياء النهائية).
   */
  function normalizeArabicText(str) {
    var s = cleanSlashSpacing(String(str == null ? '' : str).replace(/[\u0640\u064B-\u065F\u0670]/g, ''));
    if (!s) return '';
    // توحيد الهمزات والياء النهائية والألف اللينة لنفس الكلمات المتطابقة
    s = s
      .replace(/[أإآ]/g, 'ا')
      .replace(/ى(?=$|[\s\/\-:()،.,0-9])/g, 'ي')
      .replace(/كابشتو|كابيتشو/g, 'كابتشو')
      .replace(/تيشيرت/g, 'تيشرت')
      .replace(/شروال/g, 'شروال')
      .replace(/ياقه|ياقة/g, 'ياقة')
      .replace(/سوسته|سوستة/g, 'سوستة')
      .replace(/المجموعه/g, 'المجموعة')
      .replace(/الكميه/g, 'الكمية')
      .replace(/درجه/g, 'درجة')
      .replace(/صاله/g, 'صالة')
      .replace(/اطفالي|أطفالي/g, 'أطفالي')
      .replace(/رجالي/g, 'رجالي');
    return cleanSlashSpacing(s);
  }

  /**
   * تطبيع كتابة اللون ديناميكيًا (مسافات + أرقام + تشكيل + همزات + ياء نهائية + فواصل / أو ×) دون دمج الألوان المختلفة دلاليًا.
   */
  function normalizeColorPreserveMeaning(colorRaw) {
    var s = cleanSpaces(toWesternDigits(String(colorRaw == null ? '' : colorRaw).replace(/[\u0640\u064B-\u065F\u0670]/g, '')));
    if (!s || s === '--' || s === '-') return 'غير محدد (--)';
    if (s === 'غير محدد (--)') return s;
    s = s.replace(/\s*[\/×]\s*/g, '/').replace(/\s+[xX]\s+/g, '/');
    var parts = s.split('/').map(function (part) {
      var p = cleanSpaces(part)
        .replace(/[أإآ]/g, 'ا')
        .replace(/ى(?=$|[\s%\/\-:()،.,0-9])/g, 'ي')
        .replace(/ية(?=\d)/g, 'يه ');
      return cleanSpaces(p);
    }).filter(Boolean);
    if (parts.length === 0) return 'غير محدد (--)';
    return parts.join('/');
  }

  /**
   * مطابقة ديناميكية للون وبحث الألوان:
   * - توحد الهمزات والياء النهائية والمسافات والفواصل (X و X/X والمكونات الفردية)
   * - تدعم البحث الجزئي المنضبط دون إيجابيات كاذبة غير مرتبطة.
   */
  function matchesColorQuery(colorValue, queryRaw) {
    var qClean = cleanSpaces(toWesternDigits(String(queryRaw == null ? '' : queryRaw).replace(/[\u0640\u064B-\u065F\u0670]/g, '')));
    if (!qClean) return true;
    var qNorm = normalizeColorPreserveMeaning(qClean).toLowerCase();
    var cNorm = normalizeColorPreserveMeaning(colorValue).toLowerCase();
    if (!cNorm || qNorm === 'غير محدد (--)') return cNorm === qNorm;
    if (cNorm === qNorm) return true;

    var qParts = qNorm.split('/').map(cleanSpaces).filter(Boolean);
    var cParts = cNorm.split('/').map(cleanSpaces).filter(Boolean);

    // مطابقة X مع X/X أو أي تركيبة تحتوي على المكون X
    if (qParts.length === 1) {
      var qTok = qParts[0];
      if (cParts.indexOf(qTok) !== -1) return true;
      // بحث جزئي على مستوى الكلمات/المكونات (للبحث أثناء الكتابة)
      for (var ci = 0; ci < cParts.length; ci++) {
        if (cParts[ci].indexOf(qTok) !== -1) return true;
      }
      return cNorm.indexOf(qTok) !== -1;
    }

    // استعلام مركب مثل X/Y: يطابق التركيبة أو احتواء جزئي في التركيبة الموحدة
    if (cParts.length === 1 && qParts.length === 2 && qParts[0] === qParts[1]) {
      return cParts[0] === qParts[0] || cParts[0].indexOf(qParts[0]) !== -1;
    }
    return cNorm.indexOf(qNorm) !== -1;
  }

  /**
   * تحليل تركيبة ألوان الترنج بترتيب ثابت لا يُعكس أبدًا:
   * - اللون الأول = التيشيرت (shirtColor)
   * - اللون الثاني = البنطلون (pantsColor)
   */
  function parseTranjColorCombo(colorStr) {
    var norm = normalizeColorPreserveMeaning(colorStr);
    if (!norm || norm === 'غير محدد (--)') {
      return {
        normalized: norm || 'غير محدد (--)',
        isCombo: false,
        shirtColor: null,
        pantsColor: null,
        singleColor: norm || 'غير محدد (--)'
      };
    }
    var parts = norm.split('/').map(cleanSpaces).filter(Boolean);
    if (parts.length >= 2) {
      return {
        normalized: parts[0] + '/' + parts[1],
        isCombo: true,
        shirtColor: parts[0],
        pantsColor: parts[1],
        singleColor: null
      };
    }
    return {
      normalized: parts[0] || norm,
      isCombo: false,
      shirtColor: null,
      pantsColor: null,
      singleColor: parts[0] || norm
    };
  }

  function normalizeSize(sizeRaw) {
    var s = cleanSlashSpacing(toWesternDigits(sizeRaw)).toUpperCase();
    return s || 'غير محدد';
  }

  function hasKafaaKeyword(normText) {
    if (!normText) return false;
    if (
      normText.indexOf('كفاءه') !== -1 ||
      normText.indexOf('كفاءة') !== -1 ||
      normText.indexOf('كفائة') !== -1 ||
      normText.indexOf('كفائه') !== -1
    ) {
      return true;
    }
    return /(?:^|[\s\/\-:()_])(كفاء[ةه]|كفائ[ةه]|كفا[ةه])(?=$|[\s\/\-:()_])/.test(normText);
  }

  /**
   * تحديد الفئة التشغيلية من عمود الملاحظات.
   * العينات والديفوهات تُحتسب في الإنتاج الكلي فقط ولا تدخل الباكينج.
   */
  function classifyPullNote(notesRaw, piecesPerTheri) {
    var n = normalizeArabicText(notesRaw);
    var lower = n.toLowerCase();
    var out = {
      noteNormalized: n,
      categoryKey: 'other',
      categoryLabel: 'أخرى',
      batchTag: null,
      isRemnant: false,
      includedInTotalProduction: true,
      includedInPacking: false
    };

    if ((n.indexOf('ديفوهات') !== -1 || n.indexOf('ديفو') !== -1) && n.indexOf('درجة') !== -1) {
      out.categoryKey = 'defect_grade';
      out.categoryLabel = 'ديفوهات درجة';
      out.includedInPacking = false;
      return out;
    }
    if ((n.indexOf('ديفوهات') !== -1 || n.indexOf('ديفو') !== -1) && n.indexOf('مكسر') !== -1) {
      out.categoryKey = 'defect_broken';
      out.categoryLabel = 'ديفوهات مكسر';
      out.includedInPacking = false;
      return out;
    }
    if (n.indexOf('عينات') !== -1) {
      out.categoryKey = 'samples';
      out.categoryLabel = 'عينات';
      out.includedInPacking = false;
      return out;
    }
    if (n.indexOf('ثري') !== -1 || n.indexOf('ثرى') !== -1) {
      out.categoryKey = 'theri';
      out.categoryLabel = 'ثري';
      out.includedInPacking = true;
      var mPrefix = n.match(/^(\d+)\s+ثر[يى]/);
      var mParens = n.match(/\(([^)]+)\)/);
      if (n.indexOf('بواقي') !== -1) {
        out.isRemnant = true;
        out.batchTag = 'بواقي';
      } else if (mPrefix) {
        out.batchTag = mPrefix[1] + ' ثري';
      } else if (mParens) {
        out.batchTag = cleanSpaces(mParens[1]);
      }
      return out;
    }
    if (hasKafaaKeyword(n)) {
      out.categoryKey = 'kafaa';
      out.categoryLabel = 'كفاءة';
      out.includedInPacking = true;
      return out;
    }
    if (n.indexOf('درجة') !== -1) {
      out.categoryKey = 'grade';
      out.categoryLabel = 'درجة';
      out.includedInPacking = true;
      return out;
    }
    if (lower.indexOf('مكسر') !== -1) {
      out.categoryKey = 'broken';
      out.categoryLabel = 'مكسر';
      out.includedInPacking = true;
      return out;
    }
    if (Number(piecesPerTheri) > 0) {
      out.categoryKey = 'theri';
      out.categoryLabel = 'ثري';
      out.includedInPacking = true;
      return out;
    }
    return out;
  }

  /**
   * تصنيف نوع الموديل ودور القطعة (ترنج كامل / تيشرت ترنج / بنطلون ترنج / تيشرت فرداني / بنطلون فرداني).
   * يفصل بين قالب الباكينج (templateType) ونوع الموديل في إنتاج التشغيل (opsModelType)
   * بحيث لا تُضاعف أو تُصنف القطع الفردية كترنج كامل لمجرد وجود كلمة «ترنج» في الاسم أو الوصف.
   */
  function classifyItemStructure(record) {
    var deptNorm = normalizeArabicText(record.departmentRaw);
    var groupNorm = normalizeArabicText(record.groupRaw);
    var itemNorm = normalizeArabicText(record.itemNameRaw);
    // إزالة لاحقة الثري واللون لقراءة جذر اسم الصنف
    var baseItemName = cleanSpaces(itemNorm.replace(/^(?:\d+\s+)?ثر[يى]\s+/, '').split('/')[0]);

    var hasFardaniWord = baseItemName.indexOf('فرداني') !== -1 || groupNorm.indexOf('فرداني') !== -1;

    var isExplicitPants =
      deptNorm.indexOf('بنطلون') === 0 ||
      deptNorm.indexOf('شروال') === 0 ||
      baseItemName.indexOf('بنطلون') === 0 ||
      baseItemName.indexOf('شروال') === 0 ||
      /(?:^|\s)(?:بنطلون|شروال)(?=\s|$)/.test(baseItemName) && deptNorm.indexOf('ترنج') !== 0 && baseItemName.indexOf('ترنج') !== 0 ||
      (groupNorm === 'شروال' && deptNorm.indexOf('ترنج') !== 0 && baseItemName.indexOf('ترنج') !== 0) ||
      (groupNorm.indexOf('بنطلون') === 0 && deptNorm.indexOf('ترنج') !== 0 && baseItemName.indexOf('ترنج') !== 0);

    if (isExplicitPants) {
      var isTranjBottom = !hasFardaniWord && /بنطلون\s+ترنج/.test(baseItemName);
      return {
        templateType: isTranjBottom ? 'tranj' : 'pants',
        templateLabel: isTranjBottom ? 'باكينج ترنج' : 'باكينج بنطلون',
        opsModelType: 'pants',
        opsModelTypeLabel: 'بنطلون',
        pieceRole: isTranjBottom ? 'tranj_pants' : 'pants_single',
        pieceRoleLabel: isTranjBottom ? 'بنطلون ترنج' : 'بنطلون فرداني',
        isFullTranj: false,
        structureConfidence: 'explicit',
        itemNameNormalized: itemNorm,
        baseModelTitle: baseItemName,
        groupNormalized: groupNorm,
        departmentNormalized: deptNorm
      };
    }

    var isExplicitTshirt =
      deptNorm.indexOf('تيشرت') === 0 ||
      deptNorm.indexOf('سويت شيرت') === 0 ||
      baseItemName.indexOf('تيشرت') === 0 ||
      baseItemName.indexOf('سويت شيرت') === 0 ||
      ((groupNorm.indexOf('تيشرت') === 0 || groupNorm.indexOf('سويت شيرت') === 0) && deptNorm.indexOf('ترنج') !== 0 && baseItemName.indexOf('ترنج') !== 0);

    if (isExplicitTshirt) {
      var isTranjTop = !hasFardaniWord && baseItemName.indexOf('ترنج') !== -1;
      return {
        templateType: isTranjTop ? 'tranj' : 'tshirt',
        templateLabel: isTranjTop ? 'باكينج ترنج' : 'باكينج تيشرت',
        opsModelType: 'tshirt',
        opsModelTypeLabel: 'تيشيرت',
        pieceRole: isTranjTop ? 'tranj_shirt' : 'tshirt_single',
        pieceRoleLabel: isTranjTop ? 'تيشرت ترنج' : 'تيشرت',
        isFullTranj: false,
        structureConfidence: 'explicit',
        itemNameNormalized: itemNorm,
        baseModelTitle: baseItemName,
        groupNormalized: groupNorm,
        departmentNormalized: deptNorm
      };
    }

    var isActualFullTranjDept = deptNorm.indexOf('ترنج') === 0;
    var hasNoSeparateDept = !deptNorm || /^(شتوي|صيفي|رجالي|أطفالي|محير)(\s+(شتوي|صيفي|رجالي|أطفالي|محير))*$/.test(deptNorm);
    var isExplicitFullTranjNameOrGroup =
      baseItemName.indexOf('ترنج كامل') === 0 ||
      (hasNoSeparateDept && (groupNorm.indexOf('ترنج') === 0 || baseItemName.indexOf('ترنج') === 0));

    if (!hasFardaniWord && (isActualFullTranjDept || isExplicitFullTranjNameOrGroup)) {
      return {
        templateType: 'tranj',
        templateLabel: 'باكينج ترنج',
        opsModelType: 'tranj_full',
        opsModelTypeLabel: 'ترنج كامل',
        pieceRole: 'tranj_full',
        pieceRoleLabel: 'ترنج كامل',
        isFullTranj: true,
        structureConfidence: 'explicit',
        itemNameNormalized: itemNorm,
        baseModelTitle: baseItemName,
        groupNormalized: groupNorm,
        departmentNormalized: deptNorm
      };
    }

    return {
      templateType: 'tshirt',
      templateLabel: 'باكينج تيشرت',
      opsModelType: 'tshirt',
      opsModelTypeLabel: 'تيشيرت',
      pieceRole: 'tshirt_single',
      pieceRoleLabel: 'تيشرت',
      isFullTranj: false,
      structureConfidence: 'fallback',
      itemNameNormalized: itemNorm,
      baseModelTitle: baseItemName,
      groupNormalized: groupNorm,
      departmentNormalized: deptNorm
    };
  }

  function buildExactDuplicateKey(raw) {
    return [
      raw.notesRaw || '',
      raw.totalPieces,
      raw.qty,
      raw.piecesPerTheri == null ? '' : raw.piecesPerTheri,
      String(raw.sizeRaw == null ? '' : raw.sizeRaw),
      raw.colorRaw || '',
      raw.itemNameRaw || '',
      raw.itemCodeRaw || '',
      raw.shortCode || '',
      raw.groupRaw || '',
      raw.departmentRaw || '',
      raw.issuedToRaw || '',
      raw.warehouseRaw || '',
      raw.docNo || '',
      raw.docDate || ''
    ].join('\u001f');
  }

  /**
   * إثراء سجل سحب السيستم ببيانات التطبيع والتصنيف دون تغيير أي حقل أصلي.
   */
  function enrichPullRecord(raw) {
    var ptVal = raw.piecesPerTheri != null && raw.piecesPerTheri !== '' ? safeNum(raw.piecesPerTheri) : null;
    var piecesPerTheri = (ptVal != null && ptVal > 0) ? ptVal : null;
    var noteInfo = classifyPullNote(raw.notesRaw, piecesPerTheri);
    var itemInfo = classifyItemStructure(raw);
    var qty = safeNum(raw.qty);
    if (
      noteInfo.categoryKey === 'other' &&
      piecesPerTheri == null &&
      (!noteInfo.noteNormalized || /^(شتوي|صيفي|رجالي|أطفالي|محير)(\s+(شتوي|صيفي|رجالي|أطفالي|محير))*$/.test(noteInfo.noteNormalized))
    ) {
      if (
        hasKafaaKeyword(normalizeArabicText(raw.issuedToRaw)) ||
        hasKafaaKeyword(itemInfo.itemNameNormalized) ||
        hasKafaaKeyword(itemInfo.groupNormalized) ||
        hasKafaaKeyword(itemInfo.departmentNormalized)
      ) {
        noteInfo = Object.assign({}, noteInfo, {
          categoryKey: 'kafaa',
          categoryLabel: 'كفاءة',
          includedInPacking: true
        });
      }
    }
    var computedTotal = piecesPerTheri != null ? qty * piecesPerTheri : qty;
    var totalPieces = raw.totalPieces != null && raw.totalPieces !== '' ? safeNum(raw.totalPieces) : computedTotal;
    var canonicalModelNo = extractRecordModelNumber(raw);

    return Object.assign({}, raw, {
      qty: qty,
      piecesPerTheri: piecesPerTheri,
      totalPieces: totalPieces,
      computedTotalPieces: computedTotal,
      hasRowMathMismatch: Math.abs(totalPieces - computedTotal) > 1e-6,
      docDateNormalized: toWesternDigits(cleanSpaces(raw.docDate)).replace(/-/g, '/'),
      docNoNormalized: cleanSpaces(toWesternDigits(raw.docNo)),
      shortCode: canonicalModelNo,
      modelNumberNormalized: canonicalModelNo,
      colorNormalized: normalizeColorPreserveMeaning(raw.colorRaw),
      sizeNormalized: normalizeSize(raw.sizeRaw),
      warehouseNormalized: normalizeArabicText(raw.warehouseRaw),
      issuedToNormalized: normalizeArabicText(raw.issuedToRaw),
      noteNormalized: noteInfo.noteNormalized,
      categoryKey: noteInfo.categoryKey,
      categoryLabel: noteInfo.categoryLabel,
      batchTag: noteInfo.batchTag,
      isRemnant: noteInfo.isRemnant,
      includedInTotalProduction: noteInfo.includedInTotalProduction,
      includedInPacking: noteInfo.includedInPacking,
      templateType: itemInfo.templateType,
      templateLabel: itemInfo.templateLabel,
      opsModelType: itemInfo.opsModelType,
      opsModelTypeLabel: itemInfo.opsModelTypeLabel,
      pieceRole: itemInfo.pieceRole,
      pieceRoleLabel: itemInfo.pieceRoleLabel,
      isFullTranj: itemInfo.isFullTranj,
      structureConfidence: itemInfo.structureConfidence || 'explicit',
      itemNameNormalized: itemInfo.itemNameNormalized,
      baseModelTitle: itemInfo.baseModelTitle,
      groupNormalized: itemInfo.groupNormalized,
      departmentNormalized: itemInfo.departmentNormalized,
      exactDuplicateKey: buildExactDuplicateKey(raw)
    });
  }

  function enrichPullRecords(rawList) {
    return (rawList || []).map(enrichPullRecord);
  }

  /**
   * فحص التكرارات المتطابقة: يكشف عنها ويحسب كمياتها المجمّعة دون حذف أي سجل.
   */
  function analyzeDuplicates(enrichedRecords) {
    var byKey = Object.create(null);
    for (var i = 0; i < enrichedRecords.length; i++) {
      var rec = enrichedRecords[i];
      var k = rec.exactDuplicateKey;
      if (!byKey[k]) {
        byKey[k] = {
          key: k,
          sample: rec,
          rows: [],
          count: 0,
          sumQty: 0,
          sumPieces: 0
        };
      }
      byKey[k].rows.push(rec.excelRow || rec.id);
      byKey[k].count += 1;
      byKey[k].sumQty += rec.qty;
      byKey[k].sumPieces += rec.totalPieces;
    }

    var allGroups = Object.keys(byKey).map(function (k) { return byKey[k]; });
    var dupGroups = allGroups
      .filter(function (g) { return g.count > 1; })
      .sort(function (a, b) { return b.count - a.count; });

    var extraRows = 0;
    var involvedRows = 0;
    for (var j = 0; j < dupGroups.length; j++) {
      extraRows += (dupGroups[j].count - 1);
      involvedRows += dupGroups[j].count;
    }

    return {
      totalRecords: enrichedRecords.length,
      uniquePatterns: allGroups.length,
      duplicateGroupsCount: dupGroups.length,
      extraDuplicateRowsCount: extraRows,
      involvedRowsCount: involvedRows,
      groups: dupGroups
    };
  }

  function getModelTypeLabelAr(typeKey) {
    if (typeKey === 'tranj_full' || typeKey === 'tranj') return 'ترنج كامل';
    if (typeKey === 'tshirt') return 'تيشيرت';
    if (typeKey === 'pants') return 'بنطلون';
    return typeKey || 'أخرى';
  }

  function getOpsModelTypeInfo(itemInfoOrRecord) {
    var role = (itemInfoOrRecord && itemInfoOrRecord.pieceRole) ||
      (itemInfoOrRecord ? classifyItemStructure(itemInfoOrRecord).pieceRole : '');
    if (role === 'tranj_full') {
      return { opsModelType: 'tranj_full', opsModelTypeLabel: 'ترنج كامل' };
    }
    if (role === 'tranj_pants' || role === 'pants_single') {
      return { opsModelType: 'pants', opsModelTypeLabel: 'بنطلون' };
    }
    return { opsModelType: 'tshirt', opsModelTypeLabel: 'تيشيرت' };
  }

  function matchesOpsModelType(record, modelTypeFilter) {
    if (!modelTypeFilter) return true;
    var role = (record && record.pieceRole) || (record ? classifyItemStructure(record).pieceRole : '');
    if (modelTypeFilter === 'tranj_full' || modelTypeFilter === 'tranj') {
      return role === 'tranj_full';
    }
    if (modelTypeFilter === 'pants') {
      return role === 'pants_single' || role === 'tranj_pants';
    }
    if (modelTypeFilter === 'tshirt') {
      return role === 'tshirt_single' || role === 'tranj_shirt';
    }
    return record && (record.opsModelType === modelTypeFilter || record.templateType === modelTypeFilter);
  }

  function countActualSizesInPull(sizeValue) {
    var norm = normalizeSize(sizeValue);
    if (!norm || norm === 'غير محدد') return 0;
    var parts = norm.split(/[\/,،]+/).map(cleanSpaces).filter(function (s) {
      return s !== '' && s !== 'غير محدد';
    });
    var uniq = [];
    for (var i = 0; i < parts.length; i++) {
      if (uniq.indexOf(parts[i]) === -1) uniq.push(parts[i]);
    }
    return uniq.length;
  }

  /**
   * فحص معادلة عمود TOTAL الحالية:
   * - computeRecordUnifiedTotal(r) تطبق بالفعل: الترنج الكامل (tranj_full) × 2، والتيشيرت × 1، والبنطلون × 1، وأي نوع آخر × 1.
   * - لذلك عند احتساب عمود «إنتاج الترنج ×2» اعتمادًا على عمود TOTAL، لا يُضاعف الترنج الكامل مرة ثانية (منع ×4).
   */
  var TOTAL_ALREADY_DOUBLES_FULL_TRANJ = true;

  /**
   * حساب قيمة TOTAL الموحدة لسجل واحد من المصدر مباشرة:
   * - الترنج الكامل الفعلي (pieceRole === 'tranj_full'): الكمية × 2.
   * - التيشيرت / البنطلون / أي نوع آخر غير الترنج الكامل: الكمية × 1.
   * - يمنع المضاعفة المزدوجة لأنه يقرأ دائمًا من totalPieces الخام للمصدر.
   */
  function computeRecordUnifiedTotal(r) {
    if (!r) return 0;
    var role = r.pieceRole || classifyItemStructure(r).pieceRole;
    var rawPieces = Number(r.totalPieces) || 0;
    var isFullTranj = role === 'tranj_full';
    return isFullTranj ? (rawPieces * 2) : rawPieces;
  }

  /**
   * عمود «إنتاج الترنج ×2» في شيت «إنتاج التشغيل»:
   * - يعتمد على بيانات عمود TOTAL (computeRecordUnifiedTotal) بدلًا من الكمية الأصلية أو أي معادلة بعد الثري.
   * - الترنج الكامل: ×2 (محسوب بالفعل داخل TOTAL فلا يُضاعف مرة ثانية).
   * - التيشيرت: ×1.
   * - البنطلون (فرداني أو بنطلون ترنج): ×1.
   * - أي نوع آخر: ×1.
   */
  function computeOpsTranjX2(r) {
    if (!r) return 0;
    var baseTotal = computeRecordUnifiedTotal(r);
    if (TOTAL_ALREADY_DOUBLES_FULL_TRANJ) {
      return baseTotal;
    }
    var role = r.pieceRole || classifyItemStructure(r).pieceRole;
    return role === 'tranj_full' ? (baseTotal * 2) : baseTotal;
  }

  function computeRecordProductionAfterTranj(r) {
    return computeRecordUnifiedTotal(r);
  }

  /**
   * تلخيص قائمة سجلات (مثل سحب السيستم أو قائمة الانتظار أو الأرشيف) بالكمية الأصلية وقيمة TOTAL الموحدة،
   * مع منع احتساب نفس السجل (rec.id) أكثر من مرة وتفصيل كل المراحل (ثري / مكسر / كفاءة / درجة / عينات / ديفوهات).
   */
  function summarizePullRecordsTotal(enrichedRecords, registryOrWorkspace) {
    var list = Array.isArray(enrichedRecords) ? enrichedRecords : [];
    var hasReg = !!(registryOrWorkspace && (registryOrWorkspace.shortageModels || registryOrWorkspace.completedModels || registryOrWorkspace.packingCards));
    var reg = hasReg ? normalizeModelRegistry(registryOrWorkspace) : null;
    var seenIds = Object.create(null);

    var out = {
      recordsCount: 0,
      qtySum: 0,
      rawTotalPieces: 0,
      totalUnified: 0,
      tranjRawPieces: 0,
      tranjTotalUnified: 0,
      otherRawPieces: 0,
      otherTotalUnified: 0,
      packingEligibleRawPieces: 0,
      packingEligibleTotalUnified: 0,
      excludedRawPieces: 0,
      excludedTotalUnified: 0,
      byStage: {
        theri: { raw: 0, total: 0 },
        broken: { raw: 0, total: 0 },
        kafaa: { raw: 0, total: 0, affiliatedRaw: 0, affiliatedTotal: 0, standaloneRaw: 0, standaloneTotal: 0 },
        grade: { raw: 0, total: 0 },
        samples: { raw: 0, total: 0 },
        defects: { raw: 0, total: 0 }
      }
    };

    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      if (!r) continue;
      if (r.id) {
        if (seenIds[r.id]) continue;
        seenIds[r.id] = true;
      }
      var raw = Number(r.totalPieces) || 0;
      var tot = computeRecordUnifiedTotal(r);
      var isFullTranj = (r.pieceRole || classifyItemStructure(r).pieceRole) === 'tranj_full';

      out.recordsCount += 1;
      out.qtySum += Number(r.qty) || 0;
      out.rawTotalPieces += raw;
      out.totalUnified += tot;
      if (isFullTranj) {
        out.tranjRawPieces += raw;
        out.tranjTotalUnified += tot;
      } else {
        out.otherRawPieces += raw;
        out.otherTotalUnified += tot;
      }

      if (r.includedInPacking) {
        out.packingEligibleRawPieces += raw;
        out.packingEligibleTotalUnified += tot;
      } else {
        out.excludedRawPieces += raw;
        out.excludedTotalUnified += tot;
      }

      if (r.categoryKey === 'theri') {
        out.byStage.theri.raw += raw;
        out.byStage.theri.total += tot;
      } else if (r.categoryKey === 'broken') {
        out.byStage.broken.raw += raw;
        out.byStage.broken.total += tot;
      } else if (r.categoryKey === 'kafaa') {
        out.byStage.kafaa.raw += raw;
        out.byStage.kafaa.total += tot;
        if (reg) {
          var kInfo = classifyKafaaRecord(r, reg);
          if (kInfo.isStandalone) {
            out.byStage.kafaa.standaloneRaw += raw;
            out.byStage.kafaa.standaloneTotal += tot;
          } else {
            out.byStage.kafaa.affiliatedRaw += raw;
            out.byStage.kafaa.affiliatedTotal += tot;
          }
        }
      } else if (r.categoryKey === 'grade') {
        out.byStage.grade.raw += raw;
        out.byStage.grade.total += tot;
      } else if (r.categoryKey === 'samples') {
        out.byStage.samples.raw += raw;
        out.byStage.samples.total += tot;
      } else if (r.categoryKey === 'defect_broken' || r.categoryKey === 'defect_grade') {
        out.byStage.defects.raw += raw;
        out.byStage.defects.total += tot;
      }
    }

    return out;
  }

  /**
   * شيت «إنتاج التشغيل»:
   * - يستقبل بياناته من «سحب السيستم».
   * - يجمع الإنتاج اليومي حسب النوع والدرجة والمكسر والثري (+ الكفاءة والديفوهات والعينات للإنتاج الكلي).
   * - يحتفظ بتفاصيل المقاسات.
   * - يحسب TOTAL وعمود «إنتاج الترنج ×2» المعتمد على TOTAL (الترنج الكامل ×2، والباقي ×1 دون مضاعفة مزدوجة).
   */
  function aggregateOperationsProduction(enrichedRecords, filters) {
    var f = filters || {};
    var filtered = enrichedRecords.filter(function (r) {
      if (f.date && r.docDateNormalized !== f.date) return false;
      if (f.warehouse && r.warehouseNormalized !== f.warehouse) return false;
      if (f.shortCode && r.shortCode !== f.shortCode) return false;
      if (f.categoryKey && r.categoryKey !== f.categoryKey) return false;
      if (f.modelType && !matchesOpsModelType(r, f.modelType)) return false;
      if (f.colorQuery && !matchesColorQuery(r.colorNormalized, f.colorQuery)) return false;
      return true;
    });

    var map = Object.create(null);
    var totals = {
      recordsCount: 0,
      qtySum: 0,
      theriPacks: 0,
      theriPieces: 0,
      brokenPieces: 0,
      gradePieces: 0,
      kafaaPieces: 0,
      defectBrokenPieces: 0,
      defectGradePieces: 0,
      samplePieces: 0,
      totalAllPieces: 0,
      tranjRawPieces: 0,
      tranjDoubledPieces: 0,
      otherProductionPieces: 0,
      totalProductionAfterTranj: 0,
      tranjX2Total: 0,
      unifiedTotal: 0,
      totalPackingEligiblePieces: 0,
      totalExcludedFromPackingPieces: 0
    };

    var byDate = Object.create(null);
    var allSizesSet = Object.create(null);
    var seenOpsIds = Object.create(null);

    for (var i = 0; i < filtered.length; i++) {
      var r = filtered[i];
      if (r.id) {
        if (seenOpsIds[r.id]) continue;
        seenOpsIds[r.id] = true;
      }
      allSizesSet[r.sizeNormalized] = true;
      var recSizesCount = countActualSizesInPull(r.sizeNormalized);
      var recAfterTranj = computeRecordProductionAfterTranj(r);
      var recTranjX2 = computeOpsTranjX2(r);
      var isFullTranjRec = r.pieceRole === 'tranj_full';

      totals.recordsCount += 1;
      totals.qtySum += r.qty;
      totals.totalAllPieces += r.totalPieces;
      if (isFullTranjRec) {
        totals.tranjRawPieces += r.totalPieces;
        totals.tranjDoubledPieces += recAfterTranj;
      } else {
        totals.otherProductionPieces += r.totalPieces;
      }
      totals.totalProductionAfterTranj += recAfterTranj;
      totals.unifiedTotal += recAfterTranj;
      totals.tranjX2Total += recTranjX2;
      if (r.includedInPacking) totals.totalPackingEligiblePieces += r.totalPieces;
      else totals.totalExcludedFromPackingPieces += r.totalPieces;

      if (!byDate[r.docDateNormalized]) {
        byDate[r.docDateNormalized] = {
          date: r.docDateNormalized,
          rows: 0,
          theriPacks: 0,
          theriPieces: 0,
          broken: 0,
          grade: 0,
          kafaa: 0,
          defectBroken: 0,
          defectGrade: 0,
          samples: 0,
          totalAll: 0,
          totalAfterTranj: 0,
          tranjX2Total: 0
        };
      }
      var dRow = byDate[r.docDateNormalized];
      dRow.rows += 1;
      dRow.totalAll += r.totalPieces;
      dRow.totalAfterTranj += recAfterTranj;
      dRow.tranjX2Total += recTranjX2;

      var gk = [r.docDateNormalized, r.warehouseNormalized, r.shortCode, r.pieceRole, r.colorNormalized].join('||');
      if (!map[gk]) {
        map[gk] = {
          key: gk,
          docDate: r.docDateNormalized,
          warehouse: r.warehouseNormalized,
          shortCode: r.shortCode,
          templateType: r.templateType,
          opsModelType: r.opsModelType,
          modelTypeLabel: r.opsModelTypeLabel || getModelTypeLabelAr(r.opsModelType || r.templateType),
          opsModelTypeLabel: r.opsModelTypeLabel || getModelTypeLabelAr(r.opsModelType || r.templateType),
          templateLabel: r.templateLabel,
          pieceRole: r.pieceRole,
          pieceRoleLabel: r.pieceRoleLabel,
          modelTitle: r.baseModelTitle,
          department: r.departmentNormalized,
          color: r.colorNormalized,
          rowsCount: 0,
          recordIds: [],
          docs: Object.create(null),
          theriPacks: 0,
          theriPieces: 0,
          brokenPieces: 0,
          gradePieces: 0,
          kafaaPieces: 0,
          defectBrokenPieces: 0,
          defectGradePieces: 0,
          samplePieces: 0,
          totalAllPieces: 0,
          totalAfterTranj: 0,
          tranjX2Total: 0,
          sizesBreakdown: Object.create(null), // { [size]: { theriPacks, theriPieces, broken, grade, kafaa, defectBroken, defectGrade, samples, total, totalAfterTranj, tranjX2Total, sizesCount } }
          notesSeen: Object.create(null)
        };
      }
      var entry = map[gk];
      entry.rowsCount += 1;
      if (r.id) entry.recordIds.push(r.id);
      entry.docs[r.docNoNormalized] = true;
      entry.notesSeen[r.noteNormalized] = true;
      entry.totalAllPieces += r.totalPieces;
      entry.totalAfterTranj += recAfterTranj;
      entry.tranjX2Total += recTranjX2;

      if (!entry.sizesBreakdown[r.sizeNormalized]) {
        entry.sizesBreakdown[r.sizeNormalized] = {
          size: r.sizeNormalized,
          sizesCount: recSizesCount,
          theriPacks: 0,
          theriPieces: 0,
          broken: 0,
          grade: 0,
          kafaa: 0,
          defectBroken: 0,
          defectGrade: 0,
          samples: 0,
          total: 0,
          totalAfterTranj: 0,
          tranjX2Total: 0
        };
      }
      var sb = entry.sizesBreakdown[r.sizeNormalized];
      sb.total += r.totalPieces;
      sb.totalAfterTranj += recAfterTranj;
      sb.tranjX2Total += recTranjX2;

      if (r.categoryKey === 'theri') {
        entry.theriPacks += r.qty;
        entry.theriPieces += r.totalPieces;
        sb.theriPacks += r.qty;
        sb.theriPieces += r.totalPieces;
        totals.theriPacks += r.qty;
        totals.theriPieces += r.totalPieces;
        dRow.theriPacks += r.qty;
        dRow.theriPieces += r.totalPieces;
      } else if (r.categoryKey === 'broken') {
        entry.brokenPieces += r.totalPieces;
        sb.broken += r.totalPieces;
        totals.brokenPieces += r.totalPieces;
        dRow.broken += r.totalPieces;
      } else if (r.categoryKey === 'grade') {
        entry.gradePieces += r.totalPieces;
        sb.grade += r.totalPieces;
        totals.gradePieces += r.totalPieces;
        dRow.grade += r.totalPieces;
      } else if (r.categoryKey === 'kafaa') {
        entry.kafaaPieces += r.totalPieces;
        sb.kafaa += r.totalPieces;
        totals.kafaaPieces += r.totalPieces;
        dRow.kafaa += r.totalPieces;
      } else if (r.categoryKey === 'defect_broken') {
        entry.defectBrokenPieces += r.totalPieces;
        sb.defectBroken += r.totalPieces;
        totals.defectBrokenPieces += r.totalPieces;
        dRow.defectBroken += r.totalPieces;
      } else if (r.categoryKey === 'defect_grade') {
        entry.defectGradePieces += r.totalPieces;
        sb.defectGrade += r.totalPieces;
        totals.defectGradePieces += r.totalPieces;
        dRow.defectGrade += r.totalPieces;
      } else if (r.categoryKey === 'samples') {
        entry.samplePieces += r.totalPieces;
        sb.samples += r.totalPieces;
        totals.samplePieces += r.totalPieces;
        dRow.samples += r.totalPieces;
      }
    }

    var rows = Object.keys(map).map(function (k) {
      var e = map[k];
      e.docNumbers = Object.keys(e.docs);
      e.notesList = Object.keys(e.notesSeen);
      e.sizesList = Object.keys(e.sizesBreakdown).map(function (sz) { return e.sizesBreakdown[sz]; });
      return e;
    });

    rows.sort(function (a, b) {
      if (a.docDate !== b.docDate) return a.docDate < b.docDate ? -1 : 1;
      var na = parseInt(a.shortCode, 10), nb = parseInt(b.shortCode, 10);
      if (!isNaN(na) && !isNaN(nb) && na !== nb) return na - nb;
      if (a.shortCode !== b.shortCode) return a.shortCode < b.shortCode ? -1 : 1;
      return a.color.localeCompare(b.color, 'ar');
    });

    var dailySummaries = Object.keys(byDate).sort().map(function (dt) { return byDate[dt]; });

    return {
      totals: totals,
      rows: rows,
      dailySummaries: dailySummaries,
      availableSizes: Object.keys(allSizesSet)
    };
  }

  /**
   * تلخيص إنتاج التشغيل لتبويب إنتاج التشغيل والجداول التجميعية،
   * يعتمد بالكامل على نتائج aggregateOperationsProduction لضمان مطابقة جميع معادلات الإنتاج الأصلية.
   */
  function summarizeOperationsProduction(enrichedRecords, filters) {
    var agg = aggregateOperationsProduction(enrichedRecords, filters);
    var groupedRows = [];
    for (var i = 0; i < agg.rows.length; i++) {
      var row = agg.rows[i];
      if (row.sizesList && row.sizesList.length > 0) {
        for (var s = 0; s < row.sizesList.length; s++) {
          var sz = row.sizesList[s];
          groupedRows.push({
            shortCode: row.shortCode,
            itemName: row.modelTitle || row.shortCode,
            modelTypeLabel: row.modelTypeLabel || row.opsModelTypeLabel,
            color: row.color,
            size: sz.size,
            totalPieces: sz.total,
            tranjMultipliedTotal: sz.tranjX2Total != null ? sz.tranjX2Total : sz.totalAfterTranj
          });
        }
      } else {
        groupedRows.push({
          shortCode: row.shortCode,
          itemName: row.modelTitle || row.shortCode,
          modelTypeLabel: row.modelTypeLabel || row.opsModelTypeLabel,
          color: row.color,
          size: '—',
          totalPieces: row.totalAllPieces,
          tranjMultipliedTotal: row.tranjX2Total != null ? row.tranjX2Total : row.totalAfterTranj
        });
      }
    }
    return {
      totalPieces: agg.totals.totalAllPieces,
      totalUnified: agg.totals.unifiedTotal != null ? agg.totals.unifiedTotal : agg.totals.totalProductionAfterTranj,
      excludedPieces: agg.totals.totalExcludedFromPackingPieces,
      groupedRows: groupedRows,
      aggregate: agg
    };
  }

  /**
   * إرجاع سجلات «إنتاج التشغيل» النشطة فقط بعد استبعاد السجلات المحذوفة من شاشة الإنتاج،
   * مع بقاء بيانات «سحب السيستم» الأصلية وسجلات الترحيل والباكينج محفوظة دون أي مساس.
   */
  function getOperationsActiveRecords(enrichedPostedRecords, opsDeletedRecordIds) {
    var deleted = Array.isArray(opsDeletedRecordIds) ? opsDeletedRecordIds : [];
    if (deleted.length === 0) return enrichedPostedRecords || [];
    var delSet = Object.create(null);
    for (var i = 0; i < deleted.length; i++) {
      if (deleted[i]) delSet[deleted[i]] = true;
    }
    return (enrichedPostedRecords || []).filter(function (r) {
      return !r || !delSet[r.id];
    });
  }

  function getOperationsDeletionPreviewByDate(activeOpsRecords, targetDateRaw) {
    var targetDate = toWesternDigits(cleanSpaces(targetDateRaw || '')).replace(/-/g, '/');
    if (!targetDate) {
      return { ok: false, error: 'يرجى اختيار التاريخ المراد حذف إنتاجه أولًا.' };
    }
    var matching = (activeOpsRecords || []).filter(function (r) {
      return r && r.docDateNormalized === targetDate;
    });
    if (matching.length === 0) {
      return { ok: false, error: 'لا توجد سجلات إنتاج نشطة لهذا التاريخ (' + targetDate + ').' };
    }
    var pieces = 0;
    var recordIds = [];
    for (var i = 0; i < matching.length; i++) {
      pieces += Number(matching[i].totalPieces) || 0;
      if (matching[i].id) recordIds.push(matching[i].id);
    }
    return {
      ok: true,
      date: targetDate,
      recordsCount: matching.length,
      piecesCount: pieces,
      recordIds: recordIds
    };
  }

  function markOperationsRecordsDeleted(existingDeletedIds, targetRecordIds) {
    var ids = Array.isArray(targetRecordIds) ? targetRecordIds.filter(Boolean) : [];
    if (ids.length === 0) {
      return { ok: false, error: 'لا توجد سجلات محددة للحذف.' };
    }
    var next = Array.isArray(existingDeletedIds) ? existingDeletedIds.slice() : [];
    var seen = Object.create(null);
    for (var i = 0; i < next.length; i++) seen[next[i]] = true;
    var added = 0;
    for (var j = 0; j < ids.length; j++) {
      if (!seen[ids[j]]) {
        seen[ids[j]] = true;
        next.push(ids[j]);
        added += 1;
      }
    }
    return {
      ok: added > 0,
      addedCount: added,
      opsDeletedRecordIds: next
    };
  }

  function getTemplateLabel(templateType) {
    if (templateType === 'tranj') return 'باكينج ترنج';
    if (templateType === 'tshirt') return 'باكينج تيشرت';
    if (templateType === 'pants') return 'باكينج بنطلون';
    if (templateType === 'kafaa') return 'باكينج الكفاءة';
    return 'باكينج';
  }

  /**
   * بناء فهرس مرجعي موحد لشيتي «نواقص الموديلات» و«موديلات مكتملة» وبطاقات الباكينج الأساسية.
   * يضمن الفصل التام بين الكفاءة التابعة للموديلات الأساسية والكفاءة المستقلة.
   */
  function normalizeModelRegistry(registryOrWorkspace) {
    if (registryOrWorkspace && registryOrWorkspace.__normalized === true && registryOrWorkspace.byCode) {
      return registryOrWorkspace;
    }
    var src = registryOrWorkspace || {};
    var byCode = Object.create(null);
    var shortageList = Array.isArray(src.shortageModels) ? src.shortageModels : [];
    var completedList = Array.isArray(src.completedModels) ? src.completedModels : [];
    var cards = Array.isArray(src.packingCards) ? src.packingCards : [];

    function ensureEntry(rawCode) {
      var sc = normalizeModelNumber(rawCode);
      if (!sc) return null;
      if (!byCode[sc]) {
        byCode[sc] = {
          shortCode: sc,
          inShortageModels: false,
          inCompletedModels: false,
          hasBaseCard: false,
          hasKafaaCard: false,
          hasManualExternalCard: false,
          baseCardIds: [],
          baseTemplateTypes: [],
          nonKafaaTemplateTypes: [],
          kafaaCardIds: [],
          manualExternalCardIds: []
        };
      }
      return byCode[sc];
    }

    for (var i = 0; i < shortageList.length; i++) {
      var itemS = shortageList[i];
      var scS = typeof itemS === 'string' ? itemS : (itemS && itemS.shortCode);
      var eS = ensureEntry(scS);
      if (eS) eS.inShortageModels = true;
    }

    for (var j = 0; j < completedList.length; j++) {
      var itemC = completedList[j];
      var scC = typeof itemC === 'string' ? itemC : (itemC && itemC.shortCode);
      var eC = ensureEntry(scC);
      if (eC) eC.inCompletedModels = true;
    }

    for (var k = 0; k < cards.length; k++) {
      var c = cards[k];
      if (!c) continue;
      var eCard = ensureEntry(getCardModelNumber(c));
      if (!eCard) continue;
      if (c.templateType === 'kafaa') {
        eCard.hasKafaaCard = true;
        eCard.kafaaCardIds.push(c.cardId);
      } else if (c.isManualExternalCard) {
        eCard.hasManualExternalCard = true;
        eCard.manualExternalCardIds.push(c.cardId);
        if (eCard.nonKafaaTemplateTypes.indexOf(c.templateType) === -1) {
          eCard.nonKafaaTemplateTypes.push(c.templateType);
        }
      } else {
        eCard.hasBaseCard = true;
        eCard.baseCardIds.push(c.cardId);
        if (eCard.baseTemplateTypes.indexOf(c.templateType) === -1) {
          eCard.baseTemplateTypes.push(c.templateType);
        }
        if (eCard.nonKafaaTemplateTypes.indexOf(c.templateType) === -1) {
          eCard.nonKafaaTemplateTypes.push(c.templateType);
        }
      }
    }

    return {
      __normalized: true,
      byCode: byCode,
      shortageCodes: Object.keys(byCode).filter(function (sc) { return byCode[sc].inShortageModels; }),
      completedCodes: Object.keys(byCode).filter(function (sc) { return byCode[sc].inCompletedModels; })
    };
  }

  /**
   * فحص حركة مصنفة «كفاءة» وتحديد هل هي:
   * - تابعة لموديل أساسي (موجودة في «نواقص الموديلات» أو «موديلات مكتملة») -> تُربط به ولا تُنشئ باكينج كفاءة مستقلًا.
   * - كفاءة مستقلة (غير موجودة في أي من الشيتين) -> لا يُنشأ لها باكينج تلقائيًا وتُجهز يدويًا في «باكينج الكفاءة».
   */
  function classifyKafaaRecord(record, registryOrWorkspace) {
    if (!record || record.categoryKey !== 'kafaa') {
      return {
        isKafaa: false,
        classification: null,
        classificationLabel: null,
        isStandalone: false,
        sourceSheet: null,
        sourceSheetLabel: null,
        linkedBaseCardIds: []
      };
    }

    var reg = normalizeModelRegistry(registryOrWorkspace);
    var sc = extractRecordModelNumber(record);
    var entry = reg.byCode[sc];
    var inShortages = !!(entry && entry.inShortageModels);
    var inCompleted = !!(entry && entry.inCompletedModels);
    var hasBaseCard = !!(entry && entry.hasBaseCard);

    if (inShortages || inCompleted || hasBaseCard) {
      var sourceSheet = inShortages && inCompleted
        ? 'both'
        : (inShortages ? 'shortage_models' : (inCompleted ? 'completed_models' : 'base_card'));
      var sourceLabel = inShortages && inCompleted
        ? 'نواقص الموديلات والموديلات المكتملة'
        : (inShortages ? 'نواقص الموديلات' : (inCompleted ? 'موديلات مكتملة' : 'بطاقة الموديل الأساسي'));
      return {
        isKafaa: true,
        classification: 'affiliated_kafaa',
        classificationLabel: 'كفاءة تابعة للموديل الأساسي',
        isStandalone: false,
        sourceSheet: sourceSheet,
        sourceSheetLabel: sourceLabel,
        inShortageModels: inShortages,
        inCompletedModels: inCompleted,
        linkedBaseCardIds: entry ? entry.baseCardIds.slice() : []
      };
    }

    return {
      isKafaa: true,
      classification: 'standalone_kafaa',
      classificationLabel: 'كفاءة مستقلة',
      isStandalone: true,
      sourceSheet: null,
      sourceSheetLabel: 'غير موجود في نواقص الموديلات أو الموديلات المكتملة',
      inShortageModels: false,
      inCompletedModels: false,
      linkedBaseCardIds: []
    };
  }

  /**
   * فحص مطابقة نوع قالب بطاقة الباكينج مع سجل السحب عندما يكون للموديل أكثر من نوع باكينج.
   */
  function doesRecordMatchCardTemplate(record, card, sameModelCards) {
    if (!record || !card) return false;
    if (card.templateType === 'kafaa') {
      return record.categoryKey === 'kafaa';
    }
    var nonKafaaTypes = [];
    var list = Array.isArray(sameModelCards) ? sameModelCards : [card];
    for (var i = 0; i < list.length; i++) {
      var c = list[i];
      if (c && c.templateType && c.templateType !== 'kafaa' && nonKafaaTypes.indexOf(c.templateType) === -1) {
        nonKafaaTypes.push(c.templateType);
      }
    }
    if (nonKafaaTypes.indexOf(card.templateType) === -1) nonKafaaTypes.push(card.templateType);

    var multiTemplate = !!(card.filterByTemplate || nonKafaaTypes.length > 1);
    if (!multiTemplate) return true;

    var hasTranjSibling = nonKafaaTypes.indexOf('tranj') !== -1;
    if (card.templateType === 'tranj') {
      return record.templateType === 'tranj' ||
        record.pieceRole === 'tranj_full' ||
        record.pieceRole === 'tranj_shirt' ||
        record.pieceRole === 'tranj_pants';
    }
    if (card.templateType === 'tshirt') {
      if (hasTranjSibling) return record.pieceRole === 'tshirt_single';
      return record.templateType === 'tshirt' || record.pieceRole === 'tshirt_single' || record.pieceRole === 'tranj_shirt';
    }
    if (card.templateType === 'pants') {
      if (hasTranjSibling) return record.pieceRole === 'pants_single';
      return record.templateType === 'pants' || record.pieceRole === 'pants_single' || record.pieceRole === 'tranj_pants';
    }
    return true;
  }

  /**
   * تحديد بطاقات الباكينج المستهدفة فعليًا لسجل سحب سيستم قبل وبعد الترحيل.
   * - القاعدة الأساسية لقطع «كفاءة»: البحث المباشر برقم الموديل الفعلي للقطعة (extractRecordModelNumber)
   *   ومطابقته حصرًا مع بطاقات الباكينج التي تحمل نفس رقم الموديل (getCardModelNumber).
   * - لا يُسمح أبدًا بإرسال قطعة كفاءة إلى باكينج موديل آخر لمجرد أنه مفتوح.
   * - عند عدم وجود أي باكينج مطابق لرقم الموديل: يُعاد خطأ مانع صريح «لا يوجد باكينج للموديل رقم ...» ولا يُسجّل نجاح الترحيل.
   * - عند تعدد بطاقات الباكينج لنفس رقم الموديل: يتم الاختيار الحتمي وفق بنية البيانات وقواعد المشروع دون عشوائية، أو يُرفض الترحيل برسالة واضحة عند التعذر.
   */
  function resolveTargetPackingForRecord(enrichedRecord, workspaceOrState) {
    if (!enrichedRecord) {
      return {
        ok: false,
        eligibleForPacking: false,
        destinationKind: 'invalid',
        modelNumber: '',
        missingModelNumber: '',
        blockingError: 'سجل غير صالح',
        targetCards: [],
        openTargetCards: [],
        closedTargetCards: [],
        kafaaInfo: null,
        note: 'سجل غير صالح'
      };
    }

    var modelNo = extractRecordModelNumber(enrichedRecord);

    if (!enrichedRecord.includedInPacking) {
      return {
        ok: true,
        eligibleForPacking: false,
        destinationKind: 'ops_only',
        modelNumber: modelNo,
        missingModelNumber: '',
        blockingError: null,
        targetCards: [],
        openTargetCards: [],
        closedTargetCards: [],
        kafaaInfo: null,
        note: 'إنتاج التشغيل فقط (مستبعد من الباكينج)'
      };
    }

    var ws = workspaceOrState || {};
    var reg = normalizeModelRegistry(ws);
    var cards = Array.isArray(ws.packingCards) ? ws.packingCards : [];

    // مطابقة مباشرة وحصرية لبطاقات الباكينج التي تحمل نفس رقم الموديل تمامًا
    var sameModelCards = modelNo
      ? cards.filter(function (c) {
          if (!c) return false;
          if (getCardModelNumber(c) !== modelNo) return false;
          if (c.warehouseFilter && enrichedRecord.warehouseNormalized !== c.warehouseFilter) return false;
          return true;
        })
      : [];

    var kafaaCards = sameModelCards.filter(function (c) { return c.templateType === 'kafaa'; });
    var nonKafaaCards = sameModelCards.filter(function (c) { return c.templateType !== 'kafaa'; });
    var matchingModelCards = nonKafaaCards.filter(function (c) {
      return doesRecordMatchCardTemplate(enrichedRecord, c, sameModelCards);
    });

    var kInfo = enrichedRecord.categoryKey === 'kafaa' ? classifyKafaaRecord(enrichedRecord, reg) : null;
    var targetCards = [];

    if (enrichedRecord.categoryKey === 'kafaa') {
      if (!modelNo) {
        var noModelErr = 'لا يوجد رقم موديل في سجل الكفاءة؛ تعذر تحديد الباكينج المستهدف.';
        return {
          ok: false,
          eligibleForPacking: true,
          destinationKind: 'no_matching_packing',
          modelNumber: '',
          missingModelNumber: '',
          blockingError: noModelErr,
          targetCards: [],
          openTargetCards: [],
          closedTargetCards: [],
          kafaaInfo: kInfo,
          note: noModelErr
        };
      }

      if (sameModelCards.length === 0) {
        var missingMsg = 'لا يوجد باكينج للموديل رقم ' + modelNo;
        return {
          ok: false,
          eligibleForPacking: true,
          destinationKind: 'no_matching_packing',
          modelNumber: modelNo,
          missingModelNumber: modelNo,
          blockingError: missingMsg,
          targetCards: [],
          openTargetCards: [],
          closedTargetCards: [],
          kafaaInfo: kInfo,
          note: missingMsg
        };
      }

      if (sameModelCards.length === 1) {
        // مطابقة مباشرة 1-إلى-1 لنفس رقم الموديل دون أي افتراض أو بوابة مانعة
        targetCards = sameModelCards.slice();
      } else {
        // تعدد بطاقات الباكينج لنفس رقم الموديل: اختيار حتمي وفق بنية البيانات وقواعد المشروع دون عشوائية
        var distinctTypes = [];
        for (var dt = 0; dt < sameModelCards.length; dt++) {
          var tt = sameModelCards[dt].templateType;
          if (distinctTypes.indexOf(tt) === -1) distinctTypes.push(tt);
        }

        if (distinctTypes.length === 1) {
          // جميع بطاقات هذا الموديل من نفس النوع (مثل تعدد باكينجات الترنج لنفس رقم الموديل)
          targetCards = sameModelCards.slice();
        } else if (kafaaCards.length > 0 && kInfo && kInfo.isStandalone) {
          // موديل مستقل له بطاقة «باكينج الكفاءة» مخصصة بجانب بطاقة يدوية: توجيه حتمي لباكينج الكفاءة
          targetCards = kafaaCards.slice();
        } else {
          var nonKafaaDistinct = [];
          for (var nd = 0; nd < nonKafaaCards.length; nd++) {
            var nt = nonKafaaCards[nd].templateType;
            if (nonKafaaDistinct.indexOf(nt) === -1) nonKafaaDistinct.push(nt);
          }
          var typesSummary = sameModelCards.map(function (c) { return getTemplateLabel(c.templateType); }).join(' + ');

          if (nonKafaaDistinct.length > 1 && enrichedRecord.structureConfidence === 'fallback') {
            var ambigErr = 'توجد عدة بطاقات باكينج للموديل رقم ' + modelNo + ' (' + typesSummary + ') ولم يُحدَّد نوع القطعة في سجل الكفاءة؛ يرجى تحديد القسم/نوع القطعة (تيشيرت أو بنطلون أو ترنج) قبل الترحيل.';
            return {
              ok: false,
              eligibleForPacking: true,
              destinationKind: 'ambiguous_model_packing',
              modelNumber: modelNo,
              missingModelNumber: '',
              blockingError: ambigErr,
              targetCards: [],
              openTargetCards: [],
              closedTargetCards: [],
              kafaaInfo: kInfo,
              note: ambigErr
            };
          }

          if (matchingModelCards.length > 0) {
            targetCards = matchingModelCards.slice();
          } else if (kafaaCards.length > 0 && nonKafaaCards.length === 0) {
            targetCards = kafaaCards.slice();
          } else {
            var mismatchErr = 'توجد عدة بطاقات باكينج للموديل رقم ' + modelNo + ' (' + typesSummary + ') ولا توجد بطاقة مطابقة لنوع القطعة (' + (enrichedRecord.pieceRoleLabel || 'غير محدد') + ').';
            return {
              ok: false,
              eligibleForPacking: true,
              destinationKind: 'ambiguous_model_packing',
              modelNumber: modelNo,
              missingModelNumber: '',
              blockingError: mismatchErr,
              targetCards: [],
              openTargetCards: [],
              closedTargetCards: [],
              kafaaInfo: kInfo,
              note: mismatchErr
            };
          }
        }
      }
    } else {
      targetCards = matchingModelCards;
    }

    var openTargetCards = targetCards.filter(function (c) { return c.status === 'open'; });
    var closedTargetCards = targetCards.filter(function (c) { return c.status === 'closed'; });

    var destinationKind = 'awaiting_base_card';
    var note = 'إنتاج التشغيل + متاح لفتح باكينج أساسي';

    if (targetCards.length > 0) {
      destinationKind = openTargetCards.length > 0 ? 'open_packing' : 'closed_packing';
      note = targetCards.map(function (c) {
        var statusLbl = c.status === 'closed' ? 'مغلق — يدخل المعلقات للمراجعة' : 'مفتوح — تحديث تلقائي';
        return getTemplateLabel(c.templateType) + ' #' + getCardModelNumber(c) + ' (' + statusLbl + ')';
      }).join(' + ');
    }

    return {
      ok: true,
      eligibleForPacking: true,
      destinationKind: destinationKind,
      modelNumber: modelNo,
      missingModelNumber: '',
      blockingError: null,
      targetCards: targetCards,
      openTargetCards: openTargetCards,
      closedTargetCards: closedTargetCards,
      kafaaInfo: kInfo,
      note: note
    };
  }

  /**
   * حصر حركات «الكفاءة المستقلة» التي تنتظر التجهيز اليدوي لباكينج الكفاءة (دون إنشاء تلقائي).
   */
  function discoverStandaloneKafaaQueue(enrichedRecords, registryOrWorkspace) {
    var reg = normalizeModelRegistry(registryOrWorkspace);
    var allCards = (registryOrWorkspace && Array.isArray(registryOrWorkspace.packingCards))
      ? registryOrWorkspace.packingCards
      : [];
    var byCode = Object.create(null);

    for (var i = 0; i < (enrichedRecords || []).length; i++) {
      var r = enrichedRecords[i];
      if (r.categoryKey !== 'kafaa') continue;
      var recModelNoQ = extractRecordModelNumber(r);
      var linkedToNonKafaaCard = r.id && allCards.some(function (c) {
        return c && c.templateType !== 'kafaa' && Array.isArray(c.linkedKafaaRecordIds) && c.linkedKafaaRecordIds.indexOf(r.id) !== -1;
      });
      if (linkedToNonKafaaCard) continue;
      if (Array.isArray(r.postedTargetCardIds) && r.postedTargetCardIds.length > 0) {
        var routedToExistingNonKafaa = r.postedTargetCardIds.some(function (cid) {
          return allCards.some(function (c) { return c && c.cardId === cid && c.templateType !== 'kafaa'; });
        });
        if (routedToExistingNonKafaa) continue;
      }
      var kInfo = classifyKafaaRecord(r, reg);
      if (!kInfo.isStandalone) continue;

      if (!byCode[recModelNoQ]) {
        var entry = reg.byCode[recModelNoQ];
        byCode[recModelNoQ] = {
          shortCode: recModelNoQ,
          modelName: r.baseModelTitle || r.itemNameNormalized || recModelNoQ,
          warehouses: [],
          colors: [],
          docs: [],
          dates: [],
          rowsCount: 0,
          totalPieces: 0,
          totalUnified: 0,
          hasManualCard: !!(entry && entry.hasKafaaCard),
          kafaaCardIds: entry ? entry.kafaaCardIds.slice() : [],
          records: []
        };
      }

      var item = byCode[recModelNoQ];
      item.rowsCount += 1;
      item.totalPieces += r.totalPieces;
      item.totalUnified += computeRecordUnifiedTotal(r);
      item.records.push(r);
      if (item.warehouses.indexOf(r.warehouseNormalized) === -1) item.warehouses.push(r.warehouseNormalized);
      if (item.colors.indexOf(r.colorNormalized) === -1) item.colors.push(r.colorNormalized);
      if (item.docs.indexOf(r.docNoNormalized) === -1) item.docs.push(r.docNoNormalized);
      if (item.dates.indexOf(r.docDateNormalized) === -1) item.dates.push(r.docDateNormalized);
    }

    return Object.keys(byCode).map(function (sc) {
      var it = byCode[sc];
      it.dates.sort();
      return it;
    });
  }

  /**
   * التجهيز اليدوي لبطاقة «باكينج الكفاءة» لموديل مستقل (يرفض إذا كان الموديل موجودًا في نواقص أو مكتملة).
   */
  function createStandaloneKafaaCard(options, registryOrWorkspace) {
    var opts = options || {};
    var sc = normalizeModelNumber(opts.shortCode);
    if (!sc) {
      return { ok: false, error: 'يرجى إدخال رقم الموديل المختصر لإنشاء باكينج الكفاءة.' };
    }

    var reg = normalizeModelRegistry(registryOrWorkspace);
    var entry = reg.byCode[sc];
    if (entry && (entry.inShortageModels || entry.inCompletedModels || entry.hasBaseCard)) {
      var reason = entry.inShortageModels ? 'نواقص الموديلات' : (entry.inCompletedModels ? 'موديلات مكتملة' : 'بطاقات الباكينج الأساسية');
      return {
        ok: false,
        error: 'الموديل ' + sc + ' موجود في «' + reason + '» — كفاءته تابعة للموديل الأساسي ولا يُنشأ له باكينج كفاءة مستقل.'
      };
    }

    var cards = (registryOrWorkspace && Array.isArray(registryOrWorkspace.packingCards)) ? registryOrWorkspace.packingCards : [];
    var existingKafaa = cards.find(function (c) { return getCardModelNumber(c) === sc && c.templateType === 'kafaa'; });
    if (existingKafaa) {
      return {
        ok: false,
        error: 'توجد بالفعل بطاقة «باكينج الكفاءة» للموديل ' + sc + '.',
        existingCard: existingKafaa
      };
    }

    var cardId = opts.cardId || ((opts.workspaceKey || 'proto') + '-pack-kafaa-' + sc + '-' + Date.now());
    var newCard = {
      cardId: cardId,
      shortCode: sc,
      templateType: 'kafaa',
      runNumber: opts.runNumber || '',
      factory: opts.factory || 'اسبانية',
      brand: opts.brand || 'ITALIANO',
      modelName: opts.modelName || ('كفاءة مستقلة ' + sc),
      sizeRange: opts.sizeRange || 'متعدد',
      ratio: Number(opts.ratio) || 4,
      fabric: opts.fabric || '',
      season: opts.season || 'شتوي',
      status: 'open',
      colorTargets: opts.colorTargets || {},
      committedBuckets: {},
      committedExcluded: { samplesPieces: 0, defectBrokenPieces: 0, defectGradePieces: 0, recordsCount: 0 },
      committedAuditNotes: [],
      consumedRecordIds: [],
      closedPendingIds: [],
      ignoredClosedRecordIds: [],
      linkedKafaaRecordIds: [],
      lockLog: []
    };

    return { ok: true, card: newCard };
  }

  /**
   * إنشاء بطاقة باكينج يدوية لموديل جديد أو محوّل من مصنع آخر أو غير مسجل في قوائم النظام.
   * - لا تشترط وجود الموديل في «نواقص الموديلات» أو «موديلات مكتملة» أو «سحب السيستم».
   * - تبقى معزولة تمامًا ولا تُحوّل الكفاءة المستقلة إلى كفاءة تابعة.
   */
  function createManualNewModelPackingCard(options, registryOrWorkspace) {
    var opts = options || {};
    var sc = normalizeModelNumber(opts.shortCode);
    if (!sc) {
      return { ok: false, error: 'يرجى إدخال رقم الموديل لإنشاء بطاقة الباكينج.' };
    }
    var modelName = cleanSpaces(opts.modelName);
    if (!modelName) {
      return { ok: false, error: 'يرجى إدخال اسم الموديل لإنشاء بطاقة الباكينج.' };
    }
    var tpl = opts.templateType;
    if (['tranj', 'tshirt', 'pants'].indexOf(tpl) === -1) {
      return { ok: false, error: 'نوع الباكينج غير صالح (يجب اختيار ترنج أو تيشيرت أو بنطلون).' };
    }

    var cards = (registryOrWorkspace && Array.isArray(registryOrWorkspace.packingCards)) ? registryOrWorkspace.packingCards : [];
    var dupSameType = cards.find(function (c) { return getCardModelNumber(c) === sc && c.templateType === tpl; });
    if (dupSameType) {
      return {
        ok: false,
        error: 'توجد بالفعل بطاقة «' + getTemplateLabel(tpl) + '» لرقم الموديل ' + sc + '.',
        existingCard: dupSameType
      };
    }

    var defaultRatio = tpl === 'tranj' ? 4 : 5;
    var ratio = Math.max(1, Number(toWesternDigits(opts.ratio)) || defaultRatio);
    var cardId = opts.cardId || ((opts.workspaceKey || 'proto') + '-pack-ext-' + tpl + '-' + sc + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5));

    var newCard = {
      cardId: cardId,
      shortCode: sc,
      templateType: tpl,
      isManualExternalCard: true,
      creationOrigin: 'manual_new_model',
      runNumber: cleanSpaces(opts.runNumber || ''),
      factory: cleanSpaces(opts.factory || '') || 'محوّل من مصنع آخر',
      brand: cleanSpaces(opts.brand || '') || 'ITALIANO',
      modelName: modelName,
      sizeRange: cleanSpaces(opts.sizeRange || '') || (ratio === 5 ? 'M>3XL' : '18>12'),
      ratio: ratio,
      fabric: cleanSpaces(opts.fabric || ''),
      season: cleanSpaces(opts.season || '') || 'شتوي',
      notes: cleanSpaces(opts.notes || ''),
      status: 'open',
      colorTargets: {},
      committedBuckets: {},
      committedExcluded: { samplesPieces: 0, defectBrokenPieces: 0, defectGradePieces: 0, recordsCount: 0 },
      committedAuditNotes: [],
      consumedRecordIds: [],
      closedPendingIds: [],
      ignoredClosedRecordIds: [],
      linkedKafaaRecordIds: [],
      lockLog: [],
      manualEdits: createDefaultManualEdits()
    };

    return { ok: true, card: newCard };
  }

  /**
   * إحصاء السجلات حسب الموديل (الرقم المختصر) لاقتراح بطاقات الباكينج مباشرة من «سحب السيستم».
   */
  function discoverModelsFromPulls(enrichedRecords, registryOrWorkspace) {
    var reg = normalizeModelRegistry(registryOrWorkspace);
    var byModel = Object.create(null);
    for (var i = 0; i < enrichedRecords.length; i++) {
      var r = enrichedRecords[i];
      if (!byModel[r.shortCode]) {
        byModel[r.shortCode] = {
          shortCode: r.shortCode,
          templateType: r.templateType,
          templateLabel: r.templateLabel,
          warehouses: Object.create(null),
          departments: Object.create(null),
          modelNames: Object.create(null),
          piecesPerTheriSet: Object.create(null),
          colorsSet: Object.create(null),
          datesSet: Object.create(null),
          hasTranjFull: false,
          hasTranjParts: false,
          hasSingleTshirt: false,
          hasSinglePants: false,
          packingEligiblePieces: 0,
          baseEligiblePieces: 0,
          standaloneKafaaPieces: 0,
          excludedPieces: 0,
          totalRows: 0
        };
      }
      var m = byModel[r.shortCode];
      m.totalRows += 1;
      m.warehouses[r.warehouseNormalized] = true;
      m.departments[r.departmentNormalized] = true;
      m.modelNames[r.baseModelTitle] = true;
      if (r.piecesPerTheri) m.piecesPerTheriSet[r.piecesPerTheri] = true;
      if (r.includedInPacking) {
        m.colorsSet[r.colorNormalized] = true;
        m.packingEligiblePieces += r.totalPieces;
        m.packingEligibleTotalUnified = (m.packingEligibleTotalUnified || 0) + computeRecordUnifiedTotal(r);
        if (r.categoryKey === 'kafaa') {
          var kRes = classifyKafaaRecord(r, reg);
          if (kRes.isStandalone) m.standaloneKafaaPieces += r.totalPieces;
          else m.baseEligiblePieces += r.totalPieces;
        } else {
          m.baseEligiblePieces += r.totalPieces;
        }
      } else {
        m.excludedPieces += r.totalPieces;
      }
      m.datesSet[r.docDateNormalized] = true;

      if (r.pieceRole === 'tranj_full') m.hasTranjFull = true;
      if (r.pieceRole === 'tranj_shirt' || r.pieceRole === 'tranj_pants') m.hasTranjParts = true;
      if (r.pieceRole === 'tshirt_single') m.hasSingleTshirt = true;
      if (r.pieceRole === 'pants_single') m.hasSinglePants = true;
      if (r.templateType === 'tranj') {
        m.templateType = 'tranj';
        m.templateLabel = 'باكينج ترنج';
      }
    }

    return Object.keys(byModel).map(function (sc) {
      var m = byModel[sc];
      var ratios = Object.keys(m.piecesPerTheriSet).map(Number);
      var depts = Object.keys(m.departments);
      var inferredRatio = ratios.length > 0 ? ratios[0] : (depts.some(function (d) { return d.indexOf('أطفالي') !== -1 || d.indexOf('محير') !== -1; }) ? 4 : 5);
      var entry = reg.byCode[sc];
      var isStandaloneKafaaOnly = m.standaloneKafaaPieces > 0 && m.baseEligiblePieces === 0 && !(entry && (entry.inShortageModels || entry.inCompletedModels || entry.hasBaseCard));
      var effectiveType = isStandaloneKafaaOnly ? 'kafaa' : m.templateType;
      return {
        shortCode: sc,
        templateType: effectiveType,
        templateLabel: getTemplateLabel(effectiveType),
        warehouses: Object.keys(m.warehouses),
        departments: depts,
        modelNames: Object.keys(m.modelNames),
        primaryModelName: Object.keys(m.modelNames).sort(function (a, b) {
          // تفضيل الاسم الرئيسي الذي يبدأ بترنج إن وجد
          var at = a.indexOf('ترنج') === 0 ? 0 : 1;
          var bt = b.indexOf('ترنج') === 0 ? 0 : 1;
          return at - bt;
        })[0],
        defaultRatio: inferredRatio,
        ratioFromExcel: ratios.length > 0,
        colors: Object.keys(m.colorsSet),
        dates: Object.keys(m.datesSet).sort(),
        packingEligiblePieces: m.packingEligiblePieces,
        packingEligibleTotalUnified: m.packingEligibleTotalUnified || 0,
        baseEligiblePieces: m.baseEligiblePieces,
        standaloneKafaaPieces: m.standaloneKafaaPieces,
        isStandaloneKafaaOnly: isStandaloneKafaaOnly,
        excludedPieces: m.excludedPieces,
        totalRows: m.totalRows,
        hasTranjFull: m.hasTranjFull,
        hasTranjParts: m.hasTranjParts
      };
    });
  }

  function createEmptyBucket(color, targetQty) {
    return {
      color: color,
      targetQty: Number(targetQty) || 0,
      theriPacks: 0,
      // ترنج
      brokenTranj: 0,
      brokenPants: 0,
      brokenShirt: 0,
      kafaaPants: 0,
      kafaaShirt: 0,
      gradePants: 0,
      gradeShirt: 0,
      // قطعة مفردة (تيشرت / بنطلون)
      brokenSingle: 0,
      kafaaSingle: 0,
      gradeSingle: 0,
      // تتبع استثناءات وتفاصيل الإضافة وتوزيع ألوان الترنج
      fullTranjTreatedAsBrokenCount: 0,
      hasRemnantTheri: false,
      hasOverflowFromFullCombos: false,
      sourceDocs: [],
      sourceDates: [],
      ratioMismatches: [],
      distributedOrigins: []
    };
  }

  function cloneBuckets(bucketsMap) {
    var out = Object.create(null);
    var keys = Object.keys(bucketsMap || {});
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var b = bucketsMap[k];
      out[k] = Object.assign({}, b, {
        sourceDocs: (b.sourceDocs || []).slice(),
        sourceDates: (b.sourceDates || []).slice(),
        ratioMismatches: (b.ratioMismatches || []).slice(),
        distributedOrigins: Array.isArray(b.distributedOrigins)
          ? b.distributedOrigins.map(function (o) { return Object.assign({}, o); })
          : []
      });
    }
    return out;
  }

  /**
   * تجميع قائمة من سجلات سحب السيستم داخل سلال ألوان للباكينج (بدون أي تفاصيل مقاسات).
   * - يستبعد العينات والديفوهات ويعيد ملخصها منفصلًا للإنتاج الكلي.
   * - يعامل الترنج الكامل المصنف كفاءة أو درجة كمكسر داخل باكينج الترنج دون تقسيمه.
   */
  function accumulateRecordsIntoBuckets(baseBuckets, records, templateType, cardRatio) {
    var buckets = cloneBuckets(baseBuckets);
    var excluded = {
      samplesPieces: 0,
      defectBrokenPieces: 0,
      defectGradePieces: 0,
      recordsCount: 0,
      details: []
    };
    var usedRecordIds = [];
    var auditNotes = [];
    var seenRecIds = Object.create(null);

    for (var i = 0; i < records.length; i++) {
      var r = records[i];
      if (!r) continue;
      if (r.id) {
        if (seenRecIds[r.id]) continue;
        seenRecIds[r.id] = true;
      }
      usedRecordIds.push(r.id);

      if (!r.includedInPacking) {
        excluded.recordsCount += 1;
        if (r.categoryKey === 'samples') excluded.samplesPieces += r.totalPieces;
        else if (r.categoryKey === 'defect_broken') excluded.defectBrokenPieces += r.totalPieces;
        else if (r.categoryKey === 'defect_grade') excluded.defectGradePieces += r.totalPieces;
        excluded.details.push({
          id: r.id,
          docNo: r.docNoNormalized,
          docDate: r.docDateNormalized,
          categoryLabel: r.categoryLabel,
          color: r.colorNormalized,
          pieces: r.totalPieces
        });
        continue;
      }

      var clr = r.colorNormalized;
      if (!buckets[clr]) {
        buckets[clr] = createEmptyBucket(clr, 0);
      }
      var b = buckets[clr];
      if (b.sourceDocs.indexOf(r.docNoNormalized) === -1) b.sourceDocs.push(r.docNoNormalized);
      if (b.sourceDates.indexOf(r.docDateNormalized) === -1) b.sourceDates.push(r.docDateNormalized);

      if (r.categoryKey === 'theri') {
        b.theriPacks += r.qty;
        if (r.isRemnant) b.hasRemnantTheri = true;
        if (r.piecesPerTheri != null && Number(cardRatio) > 0 && r.piecesPerTheri !== Number(cardRatio)) {
          b.ratioMismatches.push({ docNo: r.docNoNormalized, pullTheriSize: r.piecesPerTheri, cardRatio: Number(cardRatio) });
        }
      } else if (templateType === 'tranj') {
        if (r.pieceRole === 'tranj_full') {
          // القاعدة المعتمدة: الترنج الكامل المصنف كفاءة أو درجة يُعامل كمكسر داخل باكينج الترنج دون تقسيمه إلى قطعتين
          b.brokenTranj += r.totalPieces;
          if (r.categoryKey === 'kafaa' || r.categoryKey === 'grade') {
            b.fullTranjTreatedAsBrokenCount += r.totalPieces;
            auditNotes.push(
              'سجل ' + r.id + ' (مستند ' + r.docNoNormalized + '): ترنج كامل مصنف «' + r.categoryLabel + '» (' + r.totalPieces + ' ترنج) عومل كمكسر ترنج داخل باكينج الترنج دون تقسيمه.'
            );
          }
        } else if (r.pieceRole === 'tranj_pants' || r.pieceRole === 'pants_single') {
          if (r.categoryKey === 'broken') b.brokenPants += r.totalPieces;
          else if (r.categoryKey === 'kafaa') b.kafaaPants += r.totalPieces;
          else if (r.categoryKey === 'grade') b.gradePants += r.totalPieces;
        } else {
          // tranj_shirt أو tshirt_single
          if (r.categoryKey === 'broken') b.brokenShirt += r.totalPieces;
          else if (r.categoryKey === 'kafaa') b.kafaaShirt += r.totalPieces;
          else if (r.categoryKey === 'grade') b.gradeShirt += r.totalPieces;
        }
      } else {
        // باكينج تيشرت أو باكينج بنطلون أو باكينج الكفاءة المستقلة (قطعة مفردة)
        if (r.categoryKey === 'broken') b.brokenSingle += r.totalPieces;
        else if (r.categoryKey === 'kafaa') b.kafaaSingle += r.totalPieces;
        else if (r.categoryKey === 'grade') b.gradeSingle += r.totalPieces;
      }
    }

    return {
      buckets: buckets,
      excluded: excluded,
      usedRecordIds: usedRecordIds,
      auditNotes: auditNotes
    };
  }

  /**
   * إرجاع جميع سجلات «سحب السيستم» التي تخص بطاقة باكينج معينة، مع تطبيق قواعد فصل الكفاءة المستقلة والتابعة.
   */
  function partitionPullRecordsForCard(card, enrichedRecords, registryOrWorkspace) {
    var reg = normalizeModelRegistry(registryOrWorkspace);
    var cardShortCode = getCardModelNumber(card);
    var allCards = (registryOrWorkspace && Array.isArray(registryOrWorkspace.packingCards))
      ? registryOrWorkspace.packingCards
      : [];
    var existingCardIdSet = Object.create(null);
    var sameModelCards = [];
    var hasCardInList = false;
    for (var aci = 0; aci < allCards.length; aci++) {
      var ac = allCards[aci];
      if (!ac) continue;
      existingCardIdSet[ac.cardId] = true;
      if (cardShortCode && getCardModelNumber(ac) === cardShortCode) {
        sameModelCards.push(ac);
        if (ac.cardId === card.cardId) hasCardInList = true;
      }
    }
    if (!hasCardInList) {
      existingCardIdSet[card.cardId] = true;
      sameModelCards.push(card);
    }

    var linkedKafaaIdSet = Object.create(null);
    var linkedArr = Array.isArray(card.linkedKafaaRecordIds) ? card.linkedKafaaRecordIds : [];
    for (var lki = 0; lki < linkedArr.length; lki++) {
      if (linkedArr[lki]) linkedKafaaIdSet[linkedArr[lki]] = true;
    }

    // ضمان التوافق عند استدعاء الحساب على بطاقة أساسية منفردة دون تمرير فهرس كامل (باستثناء البطاقات اليدوية لموديلات جديدة/محوّلة)
    var effectiveReg = reg;
    if (card.templateType !== 'kafaa' && !card.isManualExternalCard) {
      var existingEntry = reg.byCode[cardShortCode];
      if (!existingEntry || !existingEntry.hasBaseCard) {
        var clonedByCode = Object.assign({}, reg.byCode);
        clonedByCode[cardShortCode] = Object.assign({}, existingEntry || {
          shortCode: cardShortCode,
          inShortageModels: false,
          inCompletedModels: false,
          hasKafaaCard: false,
          hasManualExternalCard: false,
          baseCardIds: [],
          baseTemplateTypes: [],
          nonKafaaTemplateTypes: [],
          kafaaCardIds: [],
          manualExternalCardIds: []
        }, {
          hasBaseCard: true,
          baseCardIds: (existingEntry ? existingEntry.baseCardIds : []).concat([card.cardId]),
          baseTemplateTypes: (existingEntry && existingEntry.baseTemplateTypes.length ? existingEntry.baseTemplateTypes : [card.templateType]),
          nonKafaaTemplateTypes: (existingEntry && existingEntry.nonKafaaTemplateTypes && existingEntry.nonKafaaTemplateTypes.length ? existingEntry.nonKafaaTemplateTypes : [card.templateType])
        });
        effectiveReg = {
          __normalized: true,
          byCode: clonedByCode,
          shortageCodes: reg.shortageCodes,
          completedCodes: reg.completedCodes
        };
      }
    }

    var matching = enrichedRecords.filter(function (r) {
      if (!cardShortCode || extractRecordModelNumber(r) !== cardShortCode) return false;
      if (card.warehouseFilter && r.warehouseNormalized !== card.warehouseFilter) return false;

      var rawTargets = Array.isArray(r.postedTargetCardIds) ? r.postedTargetCardIds : [];
      var activeTargets = [];
      for (var ti = 0; ti < rawTargets.length; ti++) {
        if (rawTargets[ti] && existingCardIdSet[rawTargets[ti]]) activeTargets.push(rawTargets[ti]);
      }
      var isLinkedOnCard = !!(r.id && linkedKafaaIdSet[r.id]);
      var isExplicitlyTargetedHere = activeTargets.indexOf(card.cardId) !== -1 || isLinkedOnCard;
      var hasActiveOtherTargets = activeTargets.length > 0 && !isExplicitlyTargetedHere;

      if (card.templateType === 'kafaa') {
        if (r.categoryKey !== 'kafaa') return false;
        if (isExplicitlyTargetedHere) return true;
        if (hasActiveOtherTargets) return false;
        if (sameModelCards.length === 1 && r.postingStatus === 'posted' && r.postingBatchId && r.postingBatchId !== 'baseline') {
          return true;
        }
        return classifyKafaaRecord(r, reg).isStandalone === true;
      }

      if (r.categoryKey === 'kafaa') {
        if (isExplicitlyTargetedHere) {
          return sameModelCards.length === 1 ? true : doesRecordMatchCardTemplate(r, card, sameModelCards);
        }
        if (hasActiveOtherTargets) return false;
        var isLegacyPostedKafaa = r.postingStatus === 'posted' && r.postingBatchId && r.postingBatchId !== 'baseline';
        if (isLegacyPostedKafaa) {
          var hasSiblingKafaaCard = sameModelCards.some(function (scCard) { return scCard && scCard.templateType === 'kafaa'; });
          if (!hasSiblingKafaaCard) {
            return sameModelCards.length === 1 ? true : doesRecordMatchCardTemplate(r, card, sameModelCards);
          }
          if (classifyKafaaRecord(r, reg).isStandalone) return false;
        }
        if (card.isManualExternalCard) {
          // للبطاقات اليدوية غير المُرحّل إليها صراحةً (مثل الفحص الخام قبل الترحيل): الحفاظ على الفصل
          var extKafaa = classifyKafaaRecord(r, reg);
          if (extKafaa.classification !== 'affiliated_kafaa') return false;
        } else {
          var kRes = classifyKafaaRecord(r, effectiveReg);
          if (kRes.classification !== 'affiliated_kafaa') return false;
        }
      } else if (hasActiveOtherTargets && card.status === 'open') {
        return false;
      }

      return doesRecordMatchCardTemplate(r, card, sameModelCards);
    });

    var consumedSet = Object.create(null);
    var consumedArr = card.consumedRecordIds || [];
    for (var i = 0; i < consumedArr.length; i++) consumedSet[consumedArr[i]] = true;

    var ignoredSet = Object.create(null);
    var ignoredArr = card.ignoredClosedRecordIds || [];
    for (var j = 0; j < ignoredArr.length; j++) ignoredSet[ignoredArr[j]] = true;

    var liveOpenRecords = [];
    var blockedWhileClosedRecords = [];

    for (var k = 0; k < matching.length; k++) {
      var rec = matching[k];
      if (consumedSet[rec.id] || ignoredSet[rec.id]) continue;
      if (card.status === 'closed') {
        blockedWhileClosedRecords.push(rec);
      } else {
        // أثناء حالة «مفتوح»: إذا وصل سجل أثناء فترة إغلاق سابقة ولم يُبتّ فيه يظل موثقًا، بينما السجلات الجديدة أو المفتوحة تتجمع تلقائيًا
        if (card.closedPendingIds && card.closedPendingIds.indexOf(rec.id) !== -1) {
          blockedWhileClosedRecords.push(rec);
        } else {
          liveOpenRecords.push(rec);
        }
      }
    }

    return {
      allMatching: matching,
      liveOpenRecords: liveOpenRecords,
      blockedWhileClosedRecords: blockedWhileClosedRecords
    };
  }

  var BUCKET_NUM_FIELDS = [
    'theriPacks', 'brokenTranj', 'brokenPants', 'brokenShirt',
    'kafaaPants', 'kafaaShirt', 'gradePants', 'gradeShirt',
    'brokenSingle', 'kafaaSingle', 'gradeSingle'
  ];

  function createDefaultManualEdits() {
    return {
      colorDeltas: {},
      manualItems: [],
      deletedColors: {},
      manualLog: []
    };
  }

  function ensureCardManualEdits(card) {
    var me = (card && card.manualEdits) || {};
    return {
      colorDeltas: Object.assign({}, me.colorDeltas || {}),
      manualItems: Array.isArray(me.manualItems) ? me.manualItems.map(function (it) { return Object.assign({}, it); }) : [],
      deletedColors: Object.assign({}, me.deletedColors || {}),
      manualLog: Array.isArray(me.manualLog) ? me.manualLog.slice() : []
    };
  }

  function cloneBucketNums(bucket) {
    var out = {};
    for (var i = 0; i < BUCKET_NUM_FIELDS.length; i++) {
      var f = BUCKET_NUM_FIELDS[i];
      out[f] = Number(bucket && bucket[f]) || 0;
    }
    return out;
  }

  function hasAnyNonZeroField(bucket) {
    if (!bucket) return false;
    for (var i = 0; i < BUCKET_NUM_FIELDS.length; i++) {
      if ((Number(bucket[BUCKET_NUM_FIELDS[i]]) || 0) > 0) return true;
    }
    return false;
  }

  function addManualItemIntoBucket(bucket, item, templateType) {
    var q = Math.max(0, Number(item.qty) || 0);
    if (q <= 0) return;
    if (item.categoryKey === 'theri') {
      bucket.theriPacks += q;
    } else if (templateType === 'tranj') {
      if (item.pieceRole === 'tranj_full') {
        bucket.brokenTranj += q;
      } else if (item.pieceRole === 'tranj_pants' || item.pieceRole === 'pants_single') {
        if (item.categoryKey === 'broken') bucket.brokenPants += q;
        else if (item.categoryKey === 'kafaa') bucket.kafaaPants += q;
        else if (item.categoryKey === 'grade') bucket.gradePants += q;
      } else {
        if (item.categoryKey === 'broken') bucket.brokenShirt += q;
        else if (item.categoryKey === 'kafaa') bucket.kafaaShirt += q;
        else if (item.categoryKey === 'grade') bucket.gradeShirt += q;
      }
    } else {
      if (item.categoryKey === 'broken') bucket.brokenSingle += q;
      else if (item.categoryKey === 'kafaa') bucket.kafaaSingle += q;
      else if (item.categoryKey === 'grade') bucket.gradeSingle += q;
    }
  }

  /**
   * تطبيق التعديلات اليدوية الخاصة بالبطاقة (البنود المضافة + تعديلات الكميات/الألوان/التصنيف + المحذوفات)
   * على طبقة منفصلة فوق السجلات التلقائية دون تعديل سحب السيستم أو إنتاج التشغيل أو أي بطاقة أخرى،
   * ودون استبدالها عند حدوث ترحيل جديد.
   */
  function applyManualEditsToBuckets(autoBuckets, card, targets) {
    var me = ensureCardManualEdits(card);
    var buckets = cloneBuckets(autoBuckets);
    var manualColorFlags = Object.create(null);
    var hasManualItemsByColor = Object.create(null);

    // 1) تطبيق حذف البنود/الصفوف حسب اللقطة المسجلة وقت الحذف
    var delColors = Object.keys(me.deletedColors);
    for (var di = 0; di < delColors.length; di++) {
      var dClr = delColors[di];
      var delInfo = me.deletedColors[dClr];
      if (buckets[dClr] && delInfo && delInfo.suppressedAuto) {
        for (var fi = 0; fi < BUCKET_NUM_FIELDS.length; fi++) {
          var fld = BUCKET_NUM_FIELDS[fi];
          buckets[dClr][fld] = Math.max(0, (Number(buckets[dClr][fld]) || 0) - (Number(delInfo.suppressedAuto[fld]) || 0));
        }
      }
    }

    // 2) إضافة البنود اليدوية الجديدة
    for (var mi = 0; mi < me.manualItems.length; mi++) {
      var item = me.manualItems[mi];
      var mClr = normalizeColorPreserveMeaning(item.color);
      if (!mClr) continue;
      hasManualItemsByColor[mClr] = true;
      manualColorFlags[mClr] = true;
      if (!buckets[mClr]) {
        buckets[mClr] = createEmptyBucket(mClr, (targets && targets[mClr]) || 0);
      }
      addManualItemIntoBucket(buckets[mClr], item, card.templateType);
    }

    // 3) تطبيق تعديلات الخلايا/الكميات/التصنيف/نقل الألوان (colorDeltas)
    var deltaColors = Object.keys(me.colorDeltas);
    for (var ci = 0; ci < deltaColors.length; ci++) {
      var cClr = deltaColors[ci];
      var deltaObj = me.colorDeltas[cClr];
      if (!deltaObj) continue;
      if (!buckets[cClr]) {
        buckets[cClr] = createEmptyBucket(cClr, (targets && targets[cClr]) || 0);
      }
      var touched = false;
      for (var fj = 0; fj < BUCKET_NUM_FIELDS.length; fj++) {
        var df = BUCKET_NUM_FIELDS[fj];
        var dVal = Number(deltaObj[df]) || 0;
        if (dVal !== 0) {
          touched = true;
          buckets[cClr][df] = Math.max(0, (Number(buckets[cClr][df]) || 0) + dVal);
        }
      }
      if (touched) manualColorFlags[cClr] = true;
    }

    // إزالة الألوان المحذوفة التي أصبحت فارغة بالكامل
    for (var dk = 0; dk < delColors.length; dk++) {
      var checkClr = delColors[dk];
      if (buckets[checkClr] && !hasAnyNonZeroField(buckets[checkClr]) && !hasManualItemsByColor[checkClr] && !((targets && targets[checkClr]) > 0)) {
        delete buckets[checkClr];
      }
    }

    var hasAnyManualEdits =
      me.manualItems.length > 0 ||
      delColors.length > 0 ||
      deltaColors.some(function (k) {
        var obj = me.colorDeltas[k] || {};
        return BUCKET_NUM_FIELDS.some(function (f) { return (Number(obj[f]) || 0) !== 0; });
      });

    return {
      buckets: buckets,
      manualColorFlags: manualColorFlags,
      manualItems: me.manualItems,
      manualLog: me.manualLog,
      hasAnyManualEdits: hasAnyManualEdits
    };
  }

  function buildNormalizedTargetsMap(rawTargets) {
    var out = Object.create(null);
    var src = rawTargets || {};
    var ks = Object.keys(src);
    for (var i = 0; i < ks.length; i++) {
      var nk = normalizeColorPreserveMeaning(ks[i]);
      if (!nk) continue;
      out[nk] = Number(src[ks[i]]) || 0;
    }
    return out;
  }

  function cloneBucketsNormalized(bucketsMap) {
    var out = Object.create(null);
    var raw = cloneBuckets(bucketsMap || {});
    var ks = Object.keys(raw);
    for (var i = 0; i < ks.length; i++) {
      var k = ks[i];
      var nk = normalizeColorPreserveMeaning(k);
      var b = raw[k];
      b.color = nk;
      if (!out[nk]) {
        out[nk] = b;
      } else {
        for (var fi = 0; fi < BUCKET_NUM_FIELDS.length; fi++) {
          var fld = BUCKET_NUM_FIELDS[fi];
          out[nk][fld] = (Number(out[nk][fld]) || 0) + (Number(b[fld]) || 0);
        }
        out[nk].targetQty = Math.max(Number(out[nk].targetQty) || 0, Number(b.targetQty) || 0);
        out[nk].fullTranjTreatedAsBrokenCount = (out[nk].fullTranjTreatedAsBrokenCount || 0) + (b.fullTranjTreatedAsBrokenCount || 0);
        out[nk].hasRemnantTheri = !!(out[nk].hasRemnantTheri || b.hasRemnantTheri);
        (b.sourceDocs || []).forEach(function (d) { if (out[nk].sourceDocs.indexOf(d) === -1) out[nk].sourceDocs.push(d); });
        (b.sourceDates || []).forEach(function (d) { if (out[nk].sourceDates.indexOf(d) === -1) out[nk].sourceDates.push(d); });
        out[nk].ratioMismatches = (out[nk].ratioMismatches || []).concat(b.ratioMismatches || []);
        out[nk].distributedOrigins = (out[nk].distributedOrigins || []).concat(b.distributedOrigins || []);
      }
    }
    return out;
  }

  function getTranjBucketSideCount(bucket, ratio, side) {
    var fullUnits = ((Number(bucket && bucket.theriPacks) || 0) * (Number(ratio) || 0)) + (Number(bucket && bucket.brokenTranj) || 0);
    if (side === 'pants') {
      return fullUnits + (Number(bucket && bucket.brokenPants) || 0) + (Number(bucket && bucket.kafaaPants) || 0) + (Number(bucket && bucket.gradePants) || 0);
    }
    return fullUnits + (Number(bucket && bucket.brokenShirt) || 0) + (Number(bucket && bucket.kafaaShirt) || 0) + (Number(bucket && bucket.gradeShirt) || 0);
  }

  function getTranjBucketSideRemaining(bucket, targetUnits, ratio, side) {
    var tgt = Number(targetUnits) || 0;
    if (tgt <= 0) return 0;
    return Math.max(0, tgt - getTranjBucketSideCount(bucket, ratio, side));
  }

  function getTranjBucketFullRemaining(bucket, targetUnits, ratio) {
    var tgt = Number(targetUnits) || 0;
    if (tgt <= 0) return 0;
    var curMax = Math.max(
      getTranjBucketSideCount(bucket, ratio, 'shirt'),
      getTranjBucketSideCount(bucket, ratio, 'pants')
    );
    return Math.max(0, tgt - curMax);
  }

  function addSideQtyToTranjBucket(bucket, side, categoryKey, qty, record, cardRatio) {
    var q = Math.max(0, Number(qty) || 0);
    if (q <= 0 || !bucket) return;
    if (record) {
      if (record.docNoNormalized && bucket.sourceDocs.indexOf(record.docNoNormalized) === -1) {
        bucket.sourceDocs.push(record.docNoNormalized);
      }
      if (record.docDateNormalized && bucket.sourceDates.indexOf(record.docDateNormalized) === -1) {
        bucket.sourceDates.push(record.docDateNormalized);
      }
    }
    if (categoryKey === 'theri') {
      bucket.theriPacks += q;
      if (record && record.isRemnant) bucket.hasRemnantTheri = true;
      if (record && record.piecesPerTheri != null && Number(cardRatio) > 0 && record.piecesPerTheri !== Number(cardRatio)) {
        bucket.ratioMismatches.push({ docNo: record.docNoNormalized, pullTheriSize: record.piecesPerTheri, cardRatio: Number(cardRatio) });
      }
      return;
    }
    if (side === 'pants') {
      if (categoryKey === 'broken') bucket.brokenPants += q;
      else if (categoryKey === 'kafaa') bucket.kafaaPants += q;
      else if (categoryKey === 'grade') bucket.gradePants += q;
    } else {
      if (categoryKey === 'broken') bucket.brokenShirt += q;
      else if (categoryKey === 'kafaa') bucket.kafaaShirt += q;
      else if (categoryKey === 'grade') bucket.gradeShirt += q;
    }
  }

  /**
   * محرك توزيع ألوان الترنج على مستوى كود الموديل (يدعم تعدد التركيبات داخل باكينج واحد وتعدد باكينجات الترنج لنفس كود الموديل):
   * - يعمل على كود الموديل الواحد فقط ولا ينقل أي كمية لموديل آخر.
   * - اللون الأول في تركيبة الترنج (لون1/لون2 أو لون1 × لون2) = التيشيرت، واللون الثاني = البنطلون (دون خلط أو عكس).
   * - يراعي العدد المطلوب والمتبقي لكل تركيبة/باكينج، وعند اكتمال الأول (المتبقي = 0) ينتقل للمطابق التالي دون تجاوز المطلوب.
   * - يحتفظ بتفاصيل الألوان والسجلات الأصلية للمراجعة دون تكرار احتساب السجلات.
   */
  function allocateTranjModelRecords(targetCard, enrichedRecords, registryOrWorkspace) {
    var allCards = (registryOrWorkspace && Array.isArray(registryOrWorkspace.packingCards))
      ? registryOrWorkspace.packingCards
      : [];
    var siblingCards = [];
    var foundTarget = false;
    var targetModelNo = getCardModelNumber(targetCard);
    for (var i = 0; i < allCards.length; i++) {
      var c = allCards[i];
      if (!c || c.templateType !== 'tranj' || getCardModelNumber(c) !== targetModelNo) continue;
      if ((c.warehouseFilter || '') !== (targetCard.warehouseFilter || '')) continue;
      if (c.cardId === targetCard.cardId) {
        siblingCards.push(targetCard);
        foundTarget = true;
      } else {
        siblingCards.push(c);
      }
    }
    if (!foundTarget) siblingCards.push(targetCard);

    var statesById = Object.create(null);
    var orderedStates = [];
    var committedAllocQtyByRecId = Object.create(null);

    for (var si = 0; si < siblingCards.length; si++) {
      var scCard = siblingCards[si];
      var scRatio = Number(toWesternDigits(scCard.ratio)) || 0;
      var scTargets = buildNormalizedTargetsMap(scCard.colorTargets);
      var scBuckets = cloneBucketsNormalized(scCard.committedBuckets || {});
      var tKeys = Object.keys(scTargets);
      for (var tk = 0; tk < tKeys.length; tk++) {
        var tClr = tKeys[tk];
        if (!scBuckets[tClr]) {
          scBuckets[tClr] = createEmptyBucket(tClr, scTargets[tClr]);
        } else {
          scBuckets[tClr].targetQty = scTargets[tClr];
        }
      }
      var scPart = partitionPullRecordsForCard(scCard, enrichedRecords || [], registryOrWorkspace);
      var liveIdSet = Object.create(null);
      for (var li = 0; li < scPart.liveOpenRecords.length; li++) {
        var lr = scPart.liveOpenRecords[li];
        if (lr && lr.id) liveIdSet[lr.id] = true;
      }

      // تجميع الكميات المجمدة مسبقًا لكل سجل في البطاقات المغلقة/المستهلكة لمنع تكرار الاحتساب عبر البطاقات الشقيقة
      var allocMap = scCard.consumedRecordAllocations;
      if (allocMap && typeof allocMap === 'object') {
        var aKeys = Object.keys(allocMap);
        for (var ak = 0; ak < aKeys.length; ak++) {
          var aId = aKeys[ak];
          committedAllocQtyByRecId[aId] = (committedAllocQtyByRecId[aId] || 0) + (Number(allocMap[aId]) || 0);
        }
      } else if (siblingCards.length > 1 && Array.isArray(scCard.consumedRecordIds)) {
        for (var ci = 0; ci < scCard.consumedRecordIds.length; ci++) {
          var cid = scCard.consumedRecordIds[ci];
          if (cid) committedAllocQtyByRecId[cid] = (committedAllocQtyByRecId[cid] || 0) + 1e9;
        }
      }

      var scDeletedRaw = (scCard.manualEdits && scCard.manualEdits.deletedColors) || {};
      var scDeleted = Object.create(null);
      var dKeys = Object.keys(scDeletedRaw);
      for (var di2 = 0; di2 < dKeys.length; di2++) {
        var dn = normalizeColorPreserveMeaning(dKeys[di2]);
        if (dn) scDeleted[dn] = scDeletedRaw[dKeys[di2]];
      }

      var stObj = {
        card: scCard,
        cardId: scCard.cardId,
        ratio: scRatio,
        targets: scTargets,
        deletedColors: scDeleted,
        buckets: scBuckets,
        partitioned: scPart,
        liveIdSet: liveIdSet,
        excluded: { samplesPieces: 0, defectBrokenPieces: 0, defectGradePieces: 0, recordsCount: 0, details: [] },
        usedRecordIds: [],
        usedIdSet: Object.create(null),
        allocatedQtyByRecordId: Object.create(null),
        auditNotes: [],
        distributionLog: [],
        unallocatedOverflow: { totalPieces: 0, items: [] }
      };
      statesById[scCard.cardId] = stObj;
      orderedStates.push(stObj);
    }

    function markUsed(st, recId, allocQty) {
      if (recId && !st.usedIdSet[recId]) {
        st.usedIdSet[recId] = true;
        st.usedRecordIds.push(recId);
      }
      if (recId && allocQty > 0) {
        st.allocatedQtyByRecordId[recId] = (st.allocatedQtyByRecordId[recId] || 0) + allocQty;
      }
    }

    var openStates = orderedStates.filter(function (st) { return st.card.status === 'open'; });
    if (openStates.length === 0) {
      return {
        targetState: statesById[targetCard.cardId],
        siblingCount: siblingCards.length
      };
    }

    // جمع قائمة السجلات الحية المفتوحة الموحدة دون تكرار عبر البطاقات المفتوحة لنفس كود الموديل
    var seenRecKeys = Object.create(null);
    var combinedLive = [];
    for (var oi = 0; oi < openStates.length; oi++) {
      var oList = openStates[oi].partitioned.liveOpenRecords;
      for (var ri = 0; ri < oList.length; ri++) {
        var rec = oList[ri];
        if (!rec) continue;
        var rk = rec.id ? ('id:' + rec.id) : ('idx:' + oi + ':' + ri);
        if (seenRecKeys[rk]) continue;
        seenRecKeys[rk] = true;
        combinedLive.push(rec);
      }
    }

    function getEligibleOpenStatesForRecord(rec) {
      if (!rec || !rec.id) return openStates.slice();
      return openStates.filter(function (st) { return !!st.liveIdSet[rec.id]; });
    }

    var pass1 = [];
    var pass2 = [];

    for (var k = 0; k < combinedLive.length; k++) {
      var r = combinedLive[k];
      var elig = getEligibleOpenStatesForRecord(r);
      if (elig.length === 0) continue;

      if (!r.includedInPacking) {
        // استبعاد العينات والديفوهات من الباكينج (تُوثّق في البطاقة المفتوحة الأولى دون تكرار بين البطاقات الشقيقة)
        var exSt = elig[0];
        exSt.excluded.recordsCount += 1;
        if (r.categoryKey === 'samples') exSt.excluded.samplesPieces += r.totalPieces;
        else if (r.categoryKey === 'defect_broken') exSt.excluded.defectBrokenPieces += r.totalPieces;
        else if (r.categoryKey === 'defect_grade') exSt.excluded.defectGradePieces += r.totalPieces;
        exSt.excluded.details.push({
          id: r.id,
          docNo: r.docNoNormalized,
          docDate: r.docDateNormalized,
          categoryLabel: r.categoryLabel,
          color: r.colorNormalized,
          pieces: r.totalPieces
        });
        markUsed(exSt, r.id, 0);
        continue;
      }

      var parsedClr = parseTranjColorCombo(r.colorNormalized);
      var isFullOrExactCombo = (r.pieceRole === 'tranj_full') || parsedClr.isCombo;
      if (isFullOrExactCombo) pass1.push(r);
      else pass2.push(r);
    }

    // === المرحلة 1: الترنج الكامل (ثري / مكسر ترنج كامل) والقطع المحددة بتركيبة لونية كاملة ===
    for (var p1 = 0; p1 < pass1.length; p1++) {
      var r1 = pass1[p1];
      var elig1 = getEligibleOpenStatesForRecord(r1);
      if (elig1.length === 0) continue;
      var parsedClr1 = parseTranjColorCombo(r1.colorNormalized);
      var clr1 = parsedClr1.normalized;
      var already1 = (r1.id && committedAllocQtyByRecId[r1.id]) ? committedAllocQtyByRecId[r1.id] : 0;

      // اختيار البطاقات المفتوحة التي تحتوي على التركيبة clr1 (أو X/X عند ورود X لترنج كامل)
      var matchStates1 = elig1.filter(function (st) {
        return st.targets[clr1] != null || !!st.buckets[clr1];
      });
      if (matchStates1.length === 0 && !parsedClr1.isCombo && r1.pieceRole === 'tranj_full') {
        var pairedUniform = clr1 + '/' + clr1;
        var uniformMatches = elig1.filter(function (st) {
          return st.targets[pairedUniform] != null || !!st.buckets[pairedUniform];
        });
        if (uniformMatches.length > 0) {
          clr1 = pairedUniform;
          matchStates1 = uniformMatches;
        }
      }
      if (matchStates1.length === 0) matchStates1 = [elig1[0]];

      if (r1.categoryKey === 'theri') {
        var packsAvail = Math.max(0, (Number(r1.qty) || 0) - already1);
        if (packsAvail <= 0) continue;
        var hasTarget1Theri = matchStates1.length > 1 && matchStates1.some(function (st) { return (st.targets[clr1] || 0) > 0; });
        var packsLeft = packsAvail;

        if (hasTarget1Theri) {
          for (var mt = 0; mt < matchStates1.length && packsLeft > 0; mt++) {
            var stT = matchStates1[mt];
            var tgtT = stT.targets[clr1] || 0;
            if (tgtT <= 0) continue;
            if (!stT.buckets[clr1]) stT.buckets[clr1] = createEmptyBucket(clr1, tgtT);
            var remUnitsT = getTranjBucketFullRemaining(stT.buckets[clr1], tgtT, stT.ratio);
            var maxPacksT = stT.ratio > 0 ? Math.floor(remUnitsT / stT.ratio) : 0;
            if (maxPacksT <= 0) continue;
            var takeP = Math.min(packsLeft, maxPacksT);
            addSideQtyToTranjBucket(stT.buckets[clr1], 'full', 'theri', takeP, r1, stT.ratio);
            markUsed(stT, r1.id, takeP);
            stT.distributionLog.push({
              recordId: r1.id, originalColor: clr1, targetColor: clr1, cardId: stT.cardId,
              pieceSide: 'full', categoryKey: 'theri', qty: takeP, unit: 'packs'
            });
            packsLeft -= takeP;
          }
          if (packsLeft > 0) {
            matchStates1[0].unallocatedOverflow.totalPieces += packsLeft * (matchStates1[0].ratio || r1.piecesPerTheri || 0);
            matchStates1[0].unallocatedOverflow.items.push({
              recordId: r1.id, originalColor: clr1, pieceSide: 'full', categoryKey: 'theri',
              qty: packsLeft, unit: 'packs', docNo: r1.docNoNormalized, docDate: r1.docDateNormalized,
              reason: 'اكتمال العدد المطلوب في جميع الباكينجات المطابقة'
            });
          }
        } else {
          var dstT = matchStates1[0];
          if (!dstT.buckets[clr1]) dstT.buckets[clr1] = createEmptyBucket(clr1, dstT.targets[clr1] || 0);
          addSideQtyToTranjBucket(dstT.buckets[clr1], 'full', 'theri', packsLeft, r1, dstT.ratio);
          markUsed(dstT, r1.id, packsLeft);
        }
      } else if (r1.pieceRole === 'tranj_full') {
        var unitsAvail = Math.max(0, (Number(r1.totalPieces) || 0) - already1);
        if (unitsAvail <= 0) continue;
        var hasTarget1Full = matchStates1.length > 1 && matchStates1.some(function (st) { return (st.targets[clr1] || 0) > 0; });
        var unitsLeft = unitsAvail;

        if (hasTarget1Full) {
          for (var mf = 0; mf < matchStates1.length && unitsLeft > 0; mf++) {
            var stF = matchStates1[mf];
            var tgtF = stF.targets[clr1] || 0;
            if (tgtF <= 0) continue;
            if (!stF.buckets[clr1]) stF.buckets[clr1] = createEmptyBucket(clr1, tgtF);
            var remF = getTranjBucketFullRemaining(stF.buckets[clr1], tgtF, stF.ratio);
            if (remF <= 0) continue;
            var takeF = Math.min(unitsLeft, remF);
            var bF = stF.buckets[clr1];
            bF.brokenTranj += takeF;
            if (r1.docNoNormalized && bF.sourceDocs.indexOf(r1.docNoNormalized) === -1) bF.sourceDocs.push(r1.docNoNormalized);
            if (r1.docDateNormalized && bF.sourceDates.indexOf(r1.docDateNormalized) === -1) bF.sourceDates.push(r1.docDateNormalized);
            if (r1.categoryKey === 'kafaa' || r1.categoryKey === 'grade') {
              bF.fullTranjTreatedAsBrokenCount += takeF;
              stF.auditNotes.push(
                'سجل ' + r1.id + ' (مستند ' + r1.docNoNormalized + '): ترنج كامل مصنف «' + r1.categoryLabel + '» (' + takeF + ' ترنج) عومل كمكسر ترنج داخل باكينج الترنج دون تقسيمه.'
              );
            }
            markUsed(stF, r1.id, takeF);
            unitsLeft -= takeF;
          }
          if (unitsLeft > 0) {
            matchStates1[0].unallocatedOverflow.totalPieces += unitsLeft;
            matchStates1[0].unallocatedOverflow.items.push({
              recordId: r1.id, originalColor: clr1, pieceSide: 'full', categoryKey: r1.categoryKey,
              qty: unitsLeft, docNo: r1.docNoNormalized, docDate: r1.docDateNormalized,
              reason: 'اكتمال العدد المطلوب في جميع الباكينجات المطابقة'
            });
          }
        } else {
          var dstF = matchStates1[0];
          if (!dstF.buckets[clr1]) dstF.buckets[clr1] = createEmptyBucket(clr1, dstF.targets[clr1] || 0);
          var bF0 = dstF.buckets[clr1];
          bF0.brokenTranj += unitsLeft;
          if (r1.docNoNormalized && bF0.sourceDocs.indexOf(r1.docNoNormalized) === -1) bF0.sourceDocs.push(r1.docNoNormalized);
          if (r1.docDateNormalized && bF0.sourceDates.indexOf(r1.docDateNormalized) === -1) bF0.sourceDates.push(r1.docDateNormalized);
          if (r1.categoryKey === 'kafaa' || r1.categoryKey === 'grade') {
            bF0.fullTranjTreatedAsBrokenCount += unitsLeft;
            dstF.auditNotes.push(
              'سجل ' + r1.id + ' (مستند ' + r1.docNoNormalized + '): ترنج كامل مصنف «' + r1.categoryLabel + '» (' + unitsLeft + ' ترنج) عومل كمكسر ترنج داخل باكينج الترنج دون تقسيمه.'
            );
          }
          markUsed(dstF, r1.id, unitsLeft);
        }
      } else {
        // قطعة مفردة من الترنج لكنها مسجلة صراحة بلون تركيبة كاملة (مثل "اسود/اسود")
        var side1 = (r1.pieceRole === 'tranj_pants' || r1.pieceRole === 'pants_single') ? 'pants' : 'shirt';
        var pcsAvail1 = Math.max(0, (Number(r1.totalPieces) || 0) - already1);
        if (pcsAvail1 <= 0) continue;
        var hasTarget1Pcs = matchStates1.length > 1 && matchStates1.some(function (st) { return (st.targets[clr1] || 0) > 0; });
        var pcsLeft1 = pcsAvail1;

        if (hasTarget1Pcs) {
          for (var mp = 0; mp < matchStates1.length && pcsLeft1 > 0; mp++) {
            var stP = matchStates1[mp];
            var tgtP = stP.targets[clr1] || 0;
            if (tgtP <= 0) continue;
            if (!stP.buckets[clr1]) stP.buckets[clr1] = createEmptyBucket(clr1, tgtP);
            var remP = getTranjBucketSideRemaining(stP.buckets[clr1], tgtP, stP.ratio, side1);
            if (remP <= 0) continue;
            var takeP1 = Math.min(pcsLeft1, remP);
            addSideQtyToTranjBucket(stP.buckets[clr1], side1, r1.categoryKey, takeP1, r1, stP.ratio);
            markUsed(stP, r1.id, takeP1);
            pcsLeft1 -= takeP1;
          }
          if (pcsLeft1 > 0) {
            matchStates1[0].unallocatedOverflow.totalPieces += pcsLeft1;
            matchStates1[0].unallocatedOverflow.items.push({
              recordId: r1.id, originalColor: clr1, pieceSide: side1, categoryKey: r1.categoryKey,
              qty: pcsLeft1, docNo: r1.docNoNormalized, docDate: r1.docDateNormalized,
              reason: 'اكتمال العدد المطلوب في جميع الباكينجات المطابقة'
            });
          }
        } else {
          var dstP = matchStates1[0];
          if (!dstP.buckets[clr1]) dstP.buckets[clr1] = createEmptyBucket(clr1, dstP.targets[clr1] || 0);
          addSideQtyToTranjBucket(dstP.buckets[clr1], side1, r1.categoryKey, pcsLeft1, r1, dstP.ratio);
          markUsed(dstP, r1.id, pcsLeft1);
        }
      }
    }

    // === المرحلة 2: توزيع قطع التيشيرت والبنطلون ذات اللون المفرد حسب تركيبة (اللون الأول = تيشيرت / اللون الثاني = بنطلون) والعدد المطلوب والمتبقي ===
    for (var p2 = 0; p2 < pass2.length; p2++) {
      var r2 = pass2[p2];
      var elig2 = getEligibleOpenStatesForRecord(r2);
      if (elig2.length === 0) continue;
      var parsed2 = parseTranjColorCombo(r2.colorNormalized);
      var singleClr = parsed2.singleColor || parsed2.normalized;
      var side2 = (r2.pieceRole === 'tranj_pants' || r2.pieceRole === 'pants_single') ? 'pants' : 'shirt';
      var isTheri2 = r2.categoryKey === 'theri';
      var already2 = (r2.id && committedAllocQtyByRecId[r2.id]) ? committedAllocQtyByRecId[r2.id] : 0;
      var qtyLeft2 = Math.max(0, (isTheri2 ? (Number(r2.qty) || 0) : (Number(r2.totalPieces) || 0)) - already2);
      if (qtyLeft2 <= 0) continue;

      // بناء قائمة الخانات المرشحة بالترتيب الحتمي داخل نفس كود الموديل فقط:
      // 0) صف لون مفرد له عدد مطلوب صريح أو تم حذفه/نقله يدويًا عبر manualEdits.deletedColors (لعدم تسرب القطع المحذوفة يدويًا لتركيبة أخرى)
      // 1) جميع تركيبات ألوان الترنج (لون1/لون2) التي يطابق لونها الأول التيشيرت أو لونها الثاني البنطلون
      var candidates = [];
      for (var ei = 0; ei < elig2.length; ei++) {
        var stE = elig2[ei];
        var expTarget = stE.targets[singleClr] || 0;
        var delInfo = stE.deletedColors && stE.deletedColors[singleClr];
        var suppressedCap = (delInfo && delInfo.suppressedAuto)
          ? getTranjBucketSideCount(delInfo.suppressedAuto, stE.ratio, side2)
          : 0;
        var effectiveSingleCap = Math.max(expTarget, suppressedCap);
        if (effectiveSingleCap > 0) {
          if (!stE.buckets[singleClr]) stE.buckets[singleClr] = createEmptyBucket(singleClr, expTarget);
          candidates.push({
            state: stE,
            colorKey: singleClr,
            targetUnits: effectiveSingleCap,
            isExplicitSingle: true
          });
        }
      }
      for (var ej = 0; ej < elig2.length; ej++) {
        var stC = elig2[ej];
        var bKeys = Object.keys(stC.buckets);
        for (var bk = 0; bk < bKeys.length; bk++) {
          var ck = bKeys[bk];
          var cp = parseTranjColorCombo(ck);
          if (!cp.isCombo) continue;
          var matched = (side2 === 'shirt') ? (cp.shirtColor === singleClr) : (cp.pantsColor === singleClr);
          if (!matched) continue;
          candidates.push({
            state: stC,
            colorKey: ck,
            targetUnits: stC.targets[ck] != null ? stC.targets[ck] : (Number(stC.buckets[ck].targetQty) || 0),
            isExplicitSingle: false
          });
        }
      }

      if (candidates.length === 0) {
        // لا توجد تركيبة ترنج مطابقة لهذا اللون في هذا الموديل: يظل في صف لونه الأصلي للمراجعة دون خلط أو عكس ألوان
        var fallbackSt = elig2[0];
        if (!fallbackSt.buckets[singleClr]) fallbackSt.buckets[singleClr] = createEmptyBucket(singleClr, 0);
        addSideQtyToTranjBucket(fallbackSt.buckets[singleClr], side2, r2.categoryKey, qtyLeft2, r2, fallbackSt.ratio);
        markUsed(fallbackSt, r2.id, qtyLeft2);
        fallbackSt.distributionLog.push({
          recordId: r2.id, originalColor: singleClr, targetColor: singleClr, cardId: fallbackSt.cardId,
          pieceSide: side2, categoryKey: r2.categoryKey, qty: qtyLeft2, matchedCombo: false
        });
        continue;
      }

      var hasAnyTarget2 = candidates.some(function (cand) { return cand.targetUnits > 0; });
      if (hasAnyTarget2) {
        for (var ci2 = 0; ci2 < candidates.length && qtyLeft2 > 0; ci2++) {
          var cand = candidates[ci2];
          if (cand.targetUnits <= 0) continue;
          var bCand = cand.state.buckets[cand.colorKey];
          var remSide = getTranjBucketSideRemaining(bCand, cand.targetUnits, cand.state.ratio, side2);
          if (remSide <= 0) continue; // الباكينج/التركيبة مكتملة (المتبقي = 0) -> تخطّها للتركيبة المطابقة التالية

          var take2 = isTheri2
            ? Math.min(qtyLeft2, cand.state.ratio > 0 ? Math.floor(remSide / cand.state.ratio) : 0)
            : Math.min(qtyLeft2, remSide);
          if (take2 <= 0) continue;

          addSideQtyToTranjBucket(bCand, side2, r2.categoryKey, take2, r2, cand.state.ratio);
          if (!cand.isExplicitSingle) {
            bCand.distributedOrigins.push({
              recordId: r2.id,
              originalColor: singleClr,
              pieceSide: side2,
              categoryKey: r2.categoryKey,
              qty: take2,
              docNo: r2.docNoNormalized,
              docDate: r2.docDateNormalized
            });
          }
          markUsed(cand.state, r2.id, take2);
          cand.state.distributionLog.push({
            recordId: r2.id,
            originalColor: singleClr,
            targetColor: cand.colorKey,
            cardId: cand.state.cardId,
            pieceSide: side2,
            categoryKey: r2.categoryKey,
            qty: take2,
            matchedCombo: !cand.isExplicitSingle
          });
          qtyLeft2 -= take2;
        }

        // إذا بقي فائض بعد اكتمال العدد المطلوب -> يُضاف إلى آخر تركيبة مطابقة كفائض فعلي (+) حتى لا تُفقد أي قطعة إنتاج حقيقية من الباكينج
        if (qtyLeft2 > 0) {
          var lastCand = candidates[candidates.length - 1];
          var bLast = lastCand.state.buckets[lastCand.colorKey];
          addSideQtyToTranjBucket(bLast, side2, r2.categoryKey, qtyLeft2, r2, lastCand.state.ratio);
          if (!lastCand.isExplicitSingle) {
            bLast.distributedOrigins.push({
              recordId: r2.id,
              originalColor: singleClr,
              pieceSide: side2,
              categoryKey: r2.categoryKey,
              qty: qtyLeft2,
              docNo: r2.docNoNormalized,
              docDate: r2.docDateNormalized
            });
          }
          markUsed(lastCand.state, r2.id, qtyLeft2);
          lastCand.state.distributionLog.push({
            recordId: r2.id,
            originalColor: singleClr,
            targetColor: lastCand.colorKey,
            cardId: lastCand.state.cardId,
            pieceSide: side2,
            categoryKey: r2.categoryKey,
            qty: qtyLeft2,
            matchedCombo: !lastCand.isExplicitSingle
          });
          qtyLeft2 = 0;
        }
      } else {
        // لم يُحدَّد عدد مطلوب بعد لأي تركيبة مطابقة -> يوجّه للتركيبة المطابقة الأولى مع الاحتفاظ بالأصل للمراجعة
        var firstCand = candidates[0];
        var bFirst = firstCand.state.buckets[firstCand.colorKey];
        addSideQtyToTranjBucket(bFirst, side2, r2.categoryKey, qtyLeft2, r2, firstCand.state.ratio);
        bFirst.distributedOrigins.push({
          recordId: r2.id,
          originalColor: singleClr,
          pieceSide: side2,
          categoryKey: r2.categoryKey,
          qty: qtyLeft2,
          docNo: r2.docNoNormalized,
          docDate: r2.docDateNormalized
        });
        markUsed(firstCand.state, r2.id, qtyLeft2);
        firstCand.state.distributionLog.push({
          recordId: r2.id,
          originalColor: singleClr,
          targetColor: firstCand.colorKey,
          cardId: firstCand.state.cardId,
          pieceSide: side2,
          categoryKey: r2.categoryKey,
          qty: qtyLeft2,
          matchedCombo: true
        });
      }
    }

    return {
      targetState: statesById[targetCard.cardId],
      siblingCount: siblingCards.length
    };
  }

  /**
   * معادلات صف لون واحد داخل «باكينج ترنج» (قطعتان ×2 — مطابقة لمعادلات شيت باكينج ترنج في Excel الأصلي):
   * - قطع ثري: E = D * B9 * 2
   * - مكسر ترنج: G*2
   * - النواقص الكلية للون: Q = E + (G*2) + H + J + K + M + N + O - (C*2)  [العجز سالب والفائض موجب دون إخفاء]
   * - نواقص البنطلون: C_sub = G + (E/2) + H + K + N - C
   * - نواقص التيشيرت: E_sub = G + (E/2) + J + M + O - C
   * - تتحقق دائمًا المتطابقة: pantsDiff + shirtDiff === shortage
   */
  function computeTranjPackingRow(ck, b, targetUnits, ratio, hasManualFlag) {
    var tgt = Number(targetUnits) || 0;
    var theriRawPieces = (Number(b.theriPacks) || 0) * ratio;
    var theriPieces = theriRawPieces * 2; // قطع ثري (TOTAL) = إنتاج ثري × الرشيو × 2 (قطعتان: شيرت + بنطلون)
    var brokenTranjUnits = Number(b.brokenTranj) || 0;
    var brokenTranjPieces = brokenTranjUnits * 2; // مكسر ترنج قطعتان (تيشرت + بنطلون)
    var rawColorPieces = theriRawPieces + brokenTranjPieces + b.brokenPants + b.brokenShirt +
      b.kafaaPants + b.kafaaShirt + b.gradePants + b.gradeShirt;
    var colorTotalPieces = theriPieces + brokenTranjPieces + b.brokenPants + b.brokenShirt +
      b.kafaaPants + b.kafaaShirt + b.gradePants + b.gradeShirt;
    var targetPieces = tgt * 2; // الترنج قطعتان (تيشرت + بنطلون): المطلوب بالقطع = العدد × 2
    var shortage = colorTotalPieces - targetPieces;
    var colorPctOptionA = targetPieces > 0 ? colorTotalPieces / targetPieces : null;
    var pantsDiff = brokenTranjUnits + theriRawPieces + b.brokenPants + b.kafaaPants + b.gradePants - tgt;
    var shirtDiff = brokenTranjUnits + theriRawPieces + b.brokenShirt + b.kafaaShirt + b.gradeShirt - tgt;

    return {
      color: ck,
      targetUnits: tgt,
      targetPieces: targetPieces,
      theriPacks: b.theriPacks,
      theriRawPieces: theriRawPieces,
      theriPieces: theriPieces,
      brokenTranj: b.brokenTranj,
      brokenTranjPieces: brokenTranjPieces,
      brokenPants: b.brokenPants,
      brokenShirt: b.brokenShirt,
      kafaaPants: b.kafaaPants,
      kafaaShirt: b.kafaaShirt,
      gradePants: b.gradePants,
      gradeShirt: b.gradeShirt,
      rawColorPieces: rawColorPieces,
      colorTotalPieces: colorTotalPieces,
      colorTotalUnified: colorTotalPieces,
      shortage: shortage,
      colorPctOptionA: colorPctOptionA,
      pantsDiff: pantsDiff,
      shirtDiff: shirtDiff,
      fullTranjTreatedAsBrokenCount: b.fullTranjTreatedAsBrokenCount || 0,
      hasRemnantTheri: !!b.hasRemnantTheri,
      hasManualEdits: !!hasManualFlag,
      ratioMismatches: b.ratioMismatches || [],
      sourceDocs: b.sourceDocs || [],
      sourceDates: b.sourceDates || [],
      distributedOrigins: b.distributedOrigins || []
    };
  }

  /**
   * معادلات صف لون واحد داخل «باكينج تيشرت» (قطعة واحدة ×1 — مطابقة لشيت باكينج تيشرت في Excel الأصلي):
   * - قطع ثري: G = E * الرشيو (×1)
   * - الإجمالي الفعلي: G + H (مكسر) + J (كفاءة) + L (درجة)
   * - النواقص: M = الإجمالي الفعلي - العدد المطلوب (العجز سالب والفائض موجب دون إخفاء)
   */
  function computeTshirtPackingRow(ck, b, targetUnits, ratio, hasManualFlag) {
    var tgt = Number(targetUnits) || 0;
    var theriPcsSingle = (Number(b.theriPacks) || 0) * ratio;
    var singleTotal = theriPcsSingle + b.brokenSingle + b.kafaaSingle + b.gradeSingle;
    var shortageSingle = singleTotal - tgt;
    var pctSingleA = tgt > 0 ? singleTotal / tgt : null;

    return {
      color: ck,
      packingKind: 'tshirt',
      targetUnits: tgt,
      targetPieces: tgt,
      theriPacks: b.theriPacks,
      theriRawPieces: theriPcsSingle,
      theriPieces: theriPcsSingle,
      broken: b.brokenSingle,
      kafaa: b.kafaaSingle,
      grade: b.gradeSingle,
      rawColorPieces: singleTotal,
      colorTotalPieces: singleTotal,
      colorTotalUnified: singleTotal,
      shortage: shortageSingle,
      colorPctOptionA: pctSingleA,
      hasRemnantTheri: !!b.hasRemnantTheri,
      hasManualEdits: !!hasManualFlag,
      ratioMismatches: b.ratioMismatches || [],
      sourceDocs: b.sourceDocs || [],
      sourceDates: b.sourceDates || [],
      distributedOrigins: b.distributedOrigins || []
    };
  }

  /**
   * معادلات صف لون واحد داخل «باكينج بنطلون» (قطعة واحدة ×1 — مطابقة لشيت باكينج بنطلون في Excel الأصلي):
   * - قطع ثري: G = E * الرشيو (×1)
   * - الإجمالي الفعلي: G + H (مكسر) + J (كفاءة) + L (درجة)
   * - النواقص: M = الإجمالي الفعلي - العدد المطلوب (العجز سالب والفائض موجب دون إخفاء)
   */
  function computePantsPackingRow(ck, b, targetUnits, ratio, hasManualFlag) {
    var tgt = Number(targetUnits) || 0;
    var theriPcsSingle = (Number(b.theriPacks) || 0) * ratio;
    var singleTotal = theriPcsSingle + b.brokenSingle + b.kafaaSingle + b.gradeSingle;
    var shortageSingle = singleTotal - tgt;
    var pctSingleA = tgt > 0 ? singleTotal / tgt : null;

    return {
      color: ck,
      packingKind: 'pants',
      targetUnits: tgt,
      targetPieces: tgt,
      theriPacks: b.theriPacks,
      theriRawPieces: theriPcsSingle,
      theriPieces: theriPcsSingle,
      broken: b.brokenSingle,
      kafaa: b.kafaaSingle,
      grade: b.gradeSingle,
      rawColorPieces: singleTotal,
      colorTotalPieces: singleTotal,
      colorTotalUnified: singleTotal,
      shortage: shortageSingle,
      colorPctOptionA: pctSingleA,
      hasRemnantTheri: !!b.hasRemnantTheri,
      hasManualEdits: !!hasManualFlag,
      ratioMismatches: b.ratioMismatches || [],
      sourceDocs: b.sourceDocs || [],
      sourceDates: b.sourceDates || [],
      distributedOrigins: b.distributedOrigins || []
    };
  }

  /**
   * حساب كامل أرقام ومعادلات بطاقة الباكينج (الترنج / التيشرت / البنطلون / الكفاءة):
   * - نسبة كل لون: الخيار A (إجمالي إنتاج اللون ÷ العدد المطلوب)
   * - مقام النسب العلوية: الخيار B (إجمالي الإنتاج الفعلي) مع «تقفيل الموديل» منفصلًا (الإنتاج الفعلي ÷ العدد المطلوب)
   * - معادلة نسبة المكسر في الترنج مصححة مع الاحتفاظ بالمعادلة الأصلية للمقارنة.
   */
  function computePackingCardState(card, enrichedRecords, registryOrWorkspace) {
    var parsedRatio = parseCardRatio(card.ratio);
    var hasValidRatio = parsedRatio != null;
    var ratio = hasValidRatio ? parsedRatio : 0;
    var partitioned = partitionPullRecordsForCard(card, enrichedRecords, registryOrWorkspace);
    var targets = buildNormalizedTargetsMap(card.colorTargets);

    var accResult;
    var distributionLog = [];
    var unallocatedOverflow = { totalPieces: 0, items: [] };
    var liveAllocatedQtyByRecordId = Object.create(null);

    if (card.templateType === 'tranj') {
      var tranjAlloc = allocateTranjModelRecords(card, enrichedRecords, registryOrWorkspace);
      var tSt = tranjAlloc.targetState;
      accResult = {
        buckets: tSt.buckets,
        excluded: tSt.excluded,
        usedRecordIds: tSt.usedRecordIds,
        auditNotes: tSt.auditNotes
      };
      distributionLog = tSt.distributionLog;
      unallocatedOverflow = tSt.unallocatedOverflow;
      liveAllocatedQtyByRecordId = tSt.allocatedQtyByRecordId;
    } else {
      var baseBuckets = card.committedBuckets || Object.create(null);
      var baseWithTargets = cloneBucketsNormalized(baseBuckets);
      var targetColors = Object.keys(targets);
      for (var tc = 0; tc < targetColors.length; tc++) {
        var tClr = targetColors[tc];
        if (!baseWithTargets[tClr]) {
          baseWithTargets[tClr] = createEmptyBucket(tClr, targets[tClr]);
        }
      }

      accResult = card.status === 'open'
        ? accumulateRecordsIntoBuckets(baseWithTargets, partitioned.liveOpenRecords, card.templateType, ratio)
        : {
            buckets: baseWithTargets,
            excluded: { samplesPieces: 0, defectBrokenPieces: 0, defectGradePieces: 0, recordsCount: 0, details: [] },
            usedRecordIds: [],
            auditNotes: []
          };
    }

    var manualOverlay = applyManualEditsToBuckets(accResult.buckets, card, targets);
    var finalBuckets = manualOverlay.buckets;

    var committedExcluded = card.committedExcluded || { samplesPieces: 0, defectBrokenPieces: 0, defectGradePieces: 0, recordsCount: 0 };
    var totalExcluded = {
      samplesPieces: committedExcluded.samplesPieces + accResult.excluded.samplesPieces,
      defectBrokenPieces: committedExcluded.defectBrokenPieces + accResult.excluded.defectBrokenPieces,
      defectGradePieces: committedExcluded.defectGradePieces + accResult.excluded.defectGradePieces,
      recordsCount: committedExcluded.recordsCount + accResult.excluded.recordsCount
    };
    totalExcluded.totalExcludedPieces = totalExcluded.samplesPieces + totalExcluded.defectBrokenPieces + totalExcluded.defectGradePieces;

    var colorKeys = Object.keys(finalBuckets);
    var rows = [];
    var totals = {
      colorsCount: colorKeys.length,
      targetUnitsSum: 0,
      targetPiecesSum: 0,
      theriPacksSum: 0,
      theriRawPiecesSum: 0,
      theriPiecesSum: 0,
      brokenTranjUnitsSum: 0,
      brokenTranjPiecesSum: 0, // G25 في Excel = SUM(G)*2
      brokenPantsSum: 0,
      brokenShirtSum: 0,
      kafaaPantsSum: 0,
      kafaaShirtSum: 0,
      gradePantsSum: 0,
      gradeShirtSum: 0,
      brokenSingleSum: 0,
      kafaaSingleSum: 0,
      gradeSingleSum: 0,
      rawActualPieces: 0,
      actualTotalPieces: 0,
      unifiedTotal: 0,
      shortageSum: null,
      pantsDiffSum: null,
      shirtDiffSum: null,
      fullTranjTreatedAsBrokenSum: 0
    };

    for (var i = 0; i < colorKeys.length; i++) {
      var ck = colorKeys[i];
      var b = finalBuckets[ck];
      var targetUnits = targets[ck] != null ? (Number(targets[ck]) || 0) : (Number(b.targetQty) || 0);
      b.targetQty = targetUnits;
      var hasManualFlag = !!manualOverlay.manualColorFlags[ck];

      if (card.templateType === 'tranj') {
        var trRow = computeTranjPackingRow(ck, b, targetUnits, ratio, hasManualFlag);
        rows.push(trRow);

        totals.targetUnitsSum += trRow.targetUnits;
        totals.targetPiecesSum += trRow.targetPieces;
        totals.theriPacksSum += trRow.theriPacks;
        totals.theriRawPiecesSum += trRow.theriRawPieces;
        totals.theriPiecesSum += trRow.theriPieces;
        totals.brokenTranjUnitsSum += trRow.brokenTranj;
        totals.brokenTranjPiecesSum += trRow.brokenTranjPieces;
        totals.brokenPantsSum += trRow.brokenPants;
        totals.brokenShirtSum += trRow.brokenShirt;
        totals.kafaaPantsSum += trRow.kafaaPants;
        totals.kafaaShirtSum += trRow.kafaaShirt;
        totals.gradePantsSum += trRow.gradePants;
        totals.gradeShirtSum += trRow.gradeShirt;
        totals.rawActualPieces += trRow.rawColorPieces;
        totals.actualTotalPieces += trRow.colorTotalPieces;
        totals.unifiedTotal += trRow.colorTotalPieces;
        totals.fullTranjTreatedAsBrokenSum += (trRow.fullTranjTreatedAsBrokenCount || 0);
      } else {
        var singleRow = card.templateType === 'pants'
          ? computePantsPackingRow(ck, b, targetUnits, ratio, hasManualFlag)
          : computeTshirtPackingRow(ck, b, targetUnits, ratio, hasManualFlag);
        if (card.templateType === 'kafaa') singleRow.packingKind = 'kafaa';
        rows.push(singleRow);

        totals.targetUnitsSum += singleRow.targetUnits;
        totals.targetPiecesSum += singleRow.targetPieces;
        totals.theriPacksSum += singleRow.theriPacks;
        totals.theriRawPiecesSum += singleRow.theriRawPieces;
        totals.theriPiecesSum += singleRow.theriPieces;
        totals.brokenSingleSum += singleRow.broken;
        totals.kafaaSingleSum += singleRow.kafaa;
        totals.gradeSingleSum += singleRow.grade;
        totals.rawActualPieces += singleRow.rawColorPieces;
        totals.actualTotalPieces += singleRow.colorTotalPieces;
        totals.unifiedTotal += singleRow.colorTotalPieces;
      }
    }

    if (rows.length > 0) {
      totals.shortageSum = totals.actualTotalPieces - totals.targetPiecesSum;
      if (card.templateType === 'tranj') {
        totals.pantsDiffSum = rows.reduce(function (acc, r) { return acc + (Number(r.pantsDiff) || 0); }, 0);
        totals.shirtDiffSum = rows.reduce(function (acc, r) { return acc + (Number(r.shirtDiff) || 0); }, 0);
      }
    }

    // حساب النسب العلوية (الخيار B: مقام الإجمالي الفعلي + تقفيل الموديل منفصلًا)
    var act = totals.actualTotalPieces;
    var tgt = totals.targetPiecesSum;
    var brokenPiecesTotal = card.templateType === 'tranj'
      ? (totals.brokenTranjPiecesSum + totals.brokenPantsSum + totals.brokenShirtSum)
      : totals.brokenSingleSum;
    var kafaaPiecesTotal = card.templateType === 'tranj'
      ? (totals.kafaaPantsSum + totals.kafaaShirtSum)
      : totals.kafaaSingleSum;
    var gradePiecesTotal = card.templateType === 'tranj'
      ? (totals.gradePantsSum + totals.gradeShirtSum)
      : totals.gradeSingleSum;

    var kpisOptionB = {
      denominator: act,
      theriPct: act > 0 ? totals.theriPiecesSum / act : null,
      brokenPct: act > 0 ? brokenPiecesTotal / act : null,
      kafaaPct: act > 0 ? kafaaPiecesTotal / act : null,
      gradePct: act > 0 ? gradePiecesTotal / act : null,
      modelClosingPct: tgt > 0 ? act / tgt : null
    };

    // الاحتفاظ بالمعادلة الأصلية في Excel للمقارنة (مقامها العدد المطلوب، وفي الترنج تضرب G25*2 مرة أخرى)
    var comparisonOriginalExcel = null;
    if (card.templateType === 'tranj') {
      var buggyBrokenNumerator = totals.brokenPantsSum + totals.brokenShirtSum + (totals.brokenTranjUnitsSum * 2);
      comparisonOriginalExcel = {
        targetPiecesDenominator: tgt,
        theriPctOnTarget: tgt > 0 ? totals.theriPiecesSum / tgt : null,
        brokenPctOriginalExcelFormula: tgt > 0 ? buggyBrokenNumerator / tgt : null, // =(H25+J25+G25*2)/C25/2
        brokenPctCorrectedOnTarget: tgt > 0 ? brokenPiecesTotal / tgt : null,     // =(H25+J25+G25)/C25/2
        kafaaPctOnTarget: tgt > 0 ? kafaaPiecesTotal / tgt : null,
        gradePctOnTarget: tgt > 0 ? gradePiecesTotal / tgt : null,
        buggyBrokenPiecesCount: buggyBrokenNumerator,
        trueBrokenPiecesCount: brokenPiecesTotal
      };
    }

    return {
      card: card,
      status: card.status,
      ratio: hasValidRatio ? ratio : null,
      hasValidRatio: hasValidRatio,
      rows: rows,
      totals: totals,
      kpisOptionB: kpisOptionB,
      comparisonOriginalExcel: comparisonOriginalExcel,
      excludedFromPacking: totalExcluded,
      liveUncommittedRecordIds: accResult.usedRecordIds,
      liveRecordsCount: partitioned.liveOpenRecords.length,
      pendingDuringClosureCount: partitioned.blockedWhileClosedRecords.length,
      pendingDuringClosureRecords: partitioned.blockedWhileClosedRecords,
      auditNotes: (card.committedAuditNotes || []).concat(accResult.auditNotes),
      distributionLog: distributionLog,
      unallocatedOverflow: unallocatedOverflow,
      liveAllocatedQtyByRecordId: liveAllocatedQtyByRecordId,
      liveBucketsSnapshot: finalBuckets,
      autoBucketsSnapshot: accResult.buckets,
      liveExcludedSnapshot: accResult.excluded,
      liveAuditNotesSnapshot: accResult.auditNotes,
      manualEditsInfo: {
        hasAnyManualEdits: manualOverlay.hasAnyManualEdits,
        manualColorFlags: manualOverlay.manualColorFlags,
        manualItems: manualOverlay.manualItems,
        manualLog: manualOverlay.manualLog
      }
    };
  }

  /**
   * إحصاء إجمالي TOTAL الموحد عبر جميع بطاقات الباكينج (الترنج / التيشرت / البنطلون / الكفاءة):
   * - يمنع تكرار احتساب أي سجل تلقائي مشترك بين البطاقات، ويحافظ على دقة التعديلات اليدوية لكل بطاقة.
   */
  function aggregateAllPackingCardsTotal(packingCards, enrichedRecords, registryOrWorkspace) {
    var cards = Array.isArray(packingCards) ? packingCards : [];
    var reg = registryOrWorkspace || { packingCards: cards };
    var summary = {
      cardsCount: cards.length,
      rawActualPieces: 0,
      unifiedTotal: 0,
      excludedPieces: 0,
      byType: {
        tranj: { cards: 0, raw: 0, total: 0 },
        tshirt: { cards: 0, raw: 0, total: 0 },
        pants: { cards: 0, raw: 0, total: 0 },
        kafaa: { cards: 0, raw: 0, total: 0 }
      },
      perCard: []
    };

    var countedAutoRecordIds = Object.create(null);
    var tranjCountByCode = Object.create(null);
    for (var tcIdx = 0; tcIdx < cards.length; tcIdx++) {
      var tcCard = cards[tcIdx];
      if (tcCard && tcCard.templateType === 'tranj') {
        tranjCountByCode[tcCard.shortCode] = (tranjCountByCode[tcCard.shortCode] || 0) + 1;
      }
    }
    for (var i = 0; i < cards.length; i++) {
      var c = cards[i];
      if (!c) continue;
      var st = computePackingCardState(c, enrichedRecords || [], reg);
      var raw = st.totals.rawActualPieces;
      var tot = st.totals.unifiedTotal;

      // في باكينج الترنج متعدد البطاقات لنفس كود الموديل، يقوم موزع الألوان بتقسيم كل سجل بدون أي تكرار بين البطاقات
      var isMultiCardTranj = c.templateType === 'tranj' && (tranjCountByCode[c.shortCode] || 0) > 1;
      if (!isMultiCardTranj) {
        // منع احتساب السجلات التلقائية مرتين عند التجميع الشامل إذا تطابق رقم سجل في بطاقتين
        (c.consumedRecordIds || []).forEach(function (cid) {
          if (cid) countedAutoRecordIds[c.templateType + '|' + cid] = true;
        });
        var partC = partitionPullRecordsForCard(c, enrichedRecords || [], reg);
        var dupRecords = [];
        var seenInThisCard = Object.create(null);
        (partC.liveOpenRecords || []).forEach(function (rec) {
          if (!rec || !rec.includedInPacking) return;
          var key = rec.id ? (c.templateType + '|' + rec.id) : null;
          if (key) {
            if (seenInThisCard[key]) return;
            seenInThisCard[key] = true;
          }
          if (key && countedAutoRecordIds[key]) dupRecords.push(rec);
          else if (key) countedAutoRecordIds[key] = true;
        });
        if (dupRecords.length > 0 && c.status === 'open') {
          var dupBuckets = accumulateRecordsIntoBuckets({}, dupRecords, c.templateType, st.ratio).buckets;
          Object.keys(dupBuckets).forEach(function (clr) {
            var db = dupBuckets[clr];
            if (c.templateType === 'tranj') {
              var dTheriRaw = db.theriPacks * st.ratio;
              var dRaw = dTheriRaw + db.brokenTranj + db.brokenPants + db.brokenShirt + db.kafaaPants + db.kafaaShirt + db.gradePants + db.gradeShirt;
              var dTot = (dTheriRaw * 2) + db.brokenTranj + db.brokenPants + db.brokenShirt + db.kafaaPants + db.kafaaShirt + db.gradePants + db.gradeShirt;
              raw = Math.max(0, raw - dRaw);
              tot = Math.max(0, tot - dTot);
            } else {
              var dSingle = (db.theriPacks * st.ratio) + db.brokenSingle + db.kafaaSingle + db.gradeSingle;
              raw = Math.max(0, raw - dSingle);
              tot = Math.max(0, tot - dSingle);
            }
          });
        }
      }

      summary.rawActualPieces += raw;
      summary.unifiedTotal += tot;
      summary.excludedPieces += (st.excludedFromPacking && st.excludedFromPacking.totalExcludedPieces) || 0;
      if (summary.byType[c.templateType]) {
        summary.byType[c.templateType].cards += 1;
        summary.byType[c.templateType].raw += raw;
        summary.byType[c.templateType].total += tot;
      }
      summary.perCard.push({
        cardId: c.cardId,
        shortCode: c.shortCode,
        templateType: c.templateType,
        rawActualPieces: raw,
        unifiedTotal: tot
      });
    }
    return summary;
  }

  /**
   * إغلاق الباكينج:
   * - يجمد التراكمي حتى لحظة الإغلاق ويتوقف التجميع التلقائي.
   * - يسجل تاريخ ووقت الإغلاق واسم المستخدم.
   */
  function closePackingCard(card, enrichedRecords, userCtx, timestampIso, registryOrWorkspace) {
    if (card.status === 'closed') {
      return { ok: false, error: 'الباكينج مغلق بالفعل.', card: card };
    }
    var user = (userCtx && userCtx.name && cleanSpaces(userCtx.name)) || 'مستخدم محلي';
    var role = (userCtx && userCtx.role) || 'data_entry';
    var nowIso = timestampIso || new Date().toISOString();

    var computed = computePackingCardState(card, enrichedRecords, registryOrWorkspace);
    var partitioned = partitionPullRecordsForCard(card, enrichedRecords, registryOrWorkspace);
    var accBuckets;
    var accUsedIds;
    var accExcluded;
    var accAuditNotes;

    if (card.templateType === 'tranj') {
      accBuckets = cloneBucketsNormalized(computed.autoBucketsSnapshot || {});
      accUsedIds = (computed.liveUncommittedRecordIds || []).slice();
      // توثيق جميع السجلات التي كانت موجودة قبل لحظة الإغلاق لمنع ظهورها كـ «حركات وصلت أثناء الإغلاق»، مع تسجيل نصيب هذه البطاقة الفعلي (ولو كان 0)
      for (var pi = 0; pi < partitioned.liveOpenRecords.length; pi++) {
        var pRec = partitioned.liveOpenRecords[pi];
        if (pRec && pRec.id && accUsedIds.indexOf(pRec.id) === -1) accUsedIds.push(pRec.id);
      }
      accExcluded = computed.liveExcludedSnapshot || { samplesPieces: 0, defectBrokenPieces: 0, defectGradePieces: 0, recordsCount: 0 };
      accAuditNotes = computed.liveAuditNotesSnapshot || [];
    } else {
      var acc = accumulateRecordsIntoBuckets(card.committedBuckets || {}, partitioned.liveOpenRecords, card.templateType, Number(card.ratio) || 0);
      accBuckets = acc.buckets;
      accUsedIds = acc.usedRecordIds;
      accExcluded = acc.excluded;
      accAuditNotes = acc.auditNotes;
    }

    var prevConsumed = (card.consumedRecordIds || []).slice();
    for (var i = 0; i < accUsedIds.length; i++) {
      if (prevConsumed.indexOf(accUsedIds[i]) === -1) prevConsumed.push(accUsedIds[i]);
    }

    var nextConsumedAllocs = Object.assign({}, card.consumedRecordAllocations || {});
    var liveAllocs = computed.liveAllocatedQtyByRecordId || {};
    for (var ai = 0; ai < accUsedIds.length; ai++) {
      var aid = accUsedIds[ai];
      if (!aid) continue;
      nextConsumedAllocs[aid] = (Number(nextConsumedAllocs[aid]) || 0) + (Number(liveAllocs[aid]) || 0);
    }

    var prevExcluded = card.committedExcluded || { samplesPieces: 0, defectBrokenPieces: 0, defectGradePieces: 0, recordsCount: 0 };
    var nextExcluded = {
      samplesPieces: prevExcluded.samplesPieces + accExcluded.samplesPieces,
      defectBrokenPieces: prevExcluded.defectBrokenPieces + accExcluded.defectBrokenPieces,
      defectGradePieces: prevExcluded.defectGradePieces + accExcluded.defectGradePieces,
      recordsCount: prevExcluded.recordsCount + accExcluded.recordsCount
    };

    var nextCard = Object.assign({}, card, {
      status: 'closed',
      committedBuckets: accBuckets,
      committedExcluded: nextExcluded,
      committedAuditNotes: (card.committedAuditNotes || []).concat(accAuditNotes),
      consumedRecordIds: prevConsumed,
      consumedRecordAllocations: nextConsumedAllocs,
      lastClosedAt: nowIso,
      lastClosedBy: user,
      lockLog: (card.lockLog || []).concat([{
        id: 'log-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
        action: 'close',
        actionLabel: 'إغلاق الباكينج',
        at: nowIso,
        userName: user,
        role: role,
        totalOutputPieces: computed.totals.actualTotalPieces,
        theriPacks: computed.totals.theriPacksSum
      }])
    });

    return {
      ok: true,
      card: nextCard,
      closeAlert: {
        cardId: nextCard.cardId,
        shortCode: nextCard.shortCode,
        modelName: nextCard.modelName,
        templateType: nextCard.templateType,
        templateLabel: getTemplateLabel(nextCard.templateType),
        runNumber: nextCard.runNumber || '',
        closedAt: nowIso,
        closedBy: user,
        role: role,
        totalOutputPieces: computed.totals.actualTotalPieces
      }
    };
  }

  /**
   * إعادة فتح الباكينج:
   * - يستكمل التجميع من حيث توقف دون تصفير الكميات.
   * - الحركات التي وصلت أثناء فترة الإغلاق تبقى معلقة للمراجعة حتى لا تدخل دون علم المستخدم.
   * - يسجل تاريخ ووقت الفتح واسم المستخدم.
   */
  function reopenPackingCard(card, enrichedRecords, userCtx, timestampIso, registryOrWorkspace) {
    if (card.status === 'open') {
      return { ok: false, error: 'الباكينج مفتوح بالفعل.', card: card };
    }
    var user = (userCtx && userCtx.name && cleanSpaces(userCtx.name)) || 'مستخدم محلي';
    var role = (userCtx && userCtx.role) || 'data_entry';
    var nowIso = timestampIso || new Date().toISOString();

    var partitioned = partitionPullRecordsForCard(card, enrichedRecords, registryOrWorkspace);
    var closedPending = (card.closedPendingIds || []).slice();
    for (var i = 0; i < partitioned.blockedWhileClosedRecords.length; i++) {
      var rid = partitioned.blockedWhileClosedRecords[i].id;
      if (closedPending.indexOf(rid) === -1) closedPending.push(rid);
    }

    var computedBeforeReopen = computePackingCardState(card, enrichedRecords, registryOrWorkspace);

    var nextCard = Object.assign({}, card, {
      status: 'open',
      closedPendingIds: closedPending,
      lastReopenedAt: nowIso,
      lastReopenedBy: user,
      lockLog: (card.lockLog || []).concat([{
        id: 'log-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
        action: 'reopen',
        actionLabel: 'إعادة فتح الباكينج',
        at: nowIso,
        userName: user,
        role: role,
        totalOutputPieces: computedBeforeReopen.totals.actualTotalPieces,
        theriPacks: computedBeforeReopen.totals.theriPacksSum
      }])
    });

    return { ok: true, card: nextCard };
  }

  /**
   * إرجاع قائمة الإنذارات المستمرة لجميع بطاقات الباكينج المغلقة حاليًا.
   */
  function getClosedPackingAlerts(packingCards) {
    return (packingCards || [])
      .filter(function (c) { return c && c.status === 'closed'; })
      .map(function (c) {
        var logs = c.lockLog || [];
        var lastCloseLog = null;
        for (var i = logs.length - 1; i >= 0; i--) {
          if (logs[i].action === 'close') { lastCloseLog = logs[i]; break; }
        }
        return {
          cardId: c.cardId,
          shortCode: c.shortCode,
          modelName: c.modelName || c.shortCode,
          templateType: c.templateType,
          templateLabel: getTemplateLabel(c.templateType),
          runNumber: c.runNumber || '',
          closedAt: c.lastClosedAt || (lastCloseLog && lastCloseLog.at) || '',
          closedBy: c.lastClosedBy || (lastCloseLog && lastCloseLog.userName) || 'مستخدم غير محدد'
        };
      });
  }

  /**
   * =============== حالة مشاهدة إنذارات الباكينج المغلق (عرض فقط — لا تمس الباكينج أو سجلاته) ===============
   * مفتاح الإنذار = رقم البطاقة + وقت الإغلاق، لذا أي إغلاق جديد (حتى لنفس البطاقة بعد إعادة فتحها) ينتج إنذارًا جديدًا غير مُشاهد.
   */
  function getClosedAlertKey(alert) {
    if (!alert) return '';
    return String(alert.cardId || '') + '|' + String(alert.closedAt || '');
  }

  function partitionClosedAlertsBySeen(alerts, seenMap) {
    var seen = (seenMap && typeof seenMap === 'object') ? seenMap : {};
    var res = { unseen: [], seen: [] };
    (alerts || []).forEach(function (a) {
      var key = getClosedAlertKey(a);
      var item = Object.assign({}, a, { alertKey: key, seenInfo: seen[key] || null });
      if (seen[key]) res.seen.push(item);
      else res.unseen.push(item);
    });
    return res;
  }

  function markClosedAlertsSeen(seenMap, alertKeys, userCtx, timestampIso) {
    var next = Object.assign({}, (seenMap && typeof seenMap === 'object') ? seenMap : {});
    var user = (userCtx && userCtx.name && cleanSpaces(userCtx.name)) || 'مستخدم محلي';
    var nowIso = timestampIso || new Date().toISOString();
    var added = 0;
    (alertKeys || []).forEach(function (k) {
      if (k && !next[k]) {
        next[k] = { seenAt: nowIso, seenBy: user };
        added += 1;
      }
    });
    return { ok: added > 0, addedCount: added, seenMap: next };
  }

  function buildPackingModelGroups(packingCards, enrichedRecords, registryOrWorkspace) {
    var cards = packingCards || [];
    var reg = registryOrWorkspace || { packingCards: cards };
    var byModel = Object.create(null);

    for (var i = 0; i < cards.length; i++) {
      var c = cards[i];
      if (!byModel[c.shortCode]) {
        byModel[c.shortCode] = {
          shortCode: c.shortCode,
          modelName: c.modelName || c.shortCode,
          cards: [],
          closedCount: 0,
          openCount: 0
        };
      }
      var grp = byModel[c.shortCode];
      var computed = computePackingCardState(c, enrichedRecords || [], reg);
      if (c.status === 'closed') grp.closedCount += 1;
      else grp.openCount += 1;
      grp.cards.push({
        card: c,
        cardId: c.cardId,
        shortCode: c.shortCode,
        modelName: c.modelName || c.shortCode,
        templateType: c.templateType,
        templateLabel: getTemplateLabel(c.templateType),
        runNumber: c.runNumber || '',
        status: c.status,
        statusLabel: c.status === 'closed' ? 'مغلق' : 'مفتوح',
        rawActualPieces: computed.totals.rawActualPieces,
        actualTotalPieces: computed.totals.actualTotalPieces,
        unifiedTotal: computed.totals.unifiedTotal,
        lastClosedAt: c.lastClosedAt || null,
        lastClosedBy: c.lastClosedBy || null,
        lastReopenedAt: c.lastReopenedAt || null,
        lastReopenedBy: c.lastReopenedBy || null,
        lockLog: (c.lockLog || []).slice()
      });
    }

    return Object.keys(byModel).map(function (sc) { return byModel[sc]; });
  }

  /**
   * فهرس صفحة «الموديلات المغلقة»:
   * - بدون نص بحث: يعرض كل الموديلات التي لديها باكينج مغلق واحد على الأقل مع جميع بطاقاتها.
   * - مع البحث برقم الموديل: يعرض جميع أنواع الباكينج التابعة للموديل المطابق (مفتوح ومغلق) لتتاح إعادة فتح كل باكينج مستقلًا.
   */
  function getClosedModelsView(packingCards, enrichedRecords, searchModelQuery, registryOrWorkspace) {
    var list = buildPackingModelGroups(packingCards, enrichedRecords, registryOrWorkspace);
    var q = cleanSpaces(toWesternDigits(searchModelQuery || ''));

    if (q) {
      var exact = list.filter(function (g) { return g.shortCode === q; });
      if (exact.length > 0) return exact;
      return list.filter(function (g) { return g.shortCode.indexOf(q) !== -1; });
    }
    return list.filter(function (g) { return g.closedCount > 0; });
  }

  /**
   * البحث عن موديل داخل شيت الباكينج برقم الموديل:
   * - يُرجع جميع بطاقات الباكينج المرتبطة بالرقم ونوع كل باكينج وحالته (مفتوح / مغلق).
   * - إذا لم يوجد رقم الموديل تُرجع قائمة فارغة مع توضيح الحالة.
   */
  function searchPackingCardsByModelNumber(packingCards, enrichedRecords, searchModelQuery, registryOrWorkspace) {
    var q = cleanSpaces(toWesternDigits(searchModelQuery || ''));
    if (!q) {
      return { ok: false, query: '', groups: [], cardsCount: 0, error: 'يرجى إدخال رقم الموديل للبحث.' };
    }
    var list = buildPackingModelGroups(packingCards, enrichedRecords, registryOrWorkspace);
    var exact = list.filter(function (g) { return g.shortCode === q; });
    var matched = exact.length > 0 ? exact : list.filter(function (g) { return g.shortCode.indexOf(q) !== -1; });
    var totalCards = matched.reduce(function (acc, g) { return acc + g.cards.length; }, 0);
    return {
      ok: matched.length > 0,
      query: q,
      groups: matched,
      cardsCount: totalCards,
      notFoundMessage: matched.length === 0 ? ('الموديل رقم «' + q + '» غير موجود في بطاقات الباكينج.') : ''
    };
  }

  /**
   * البت في حركات وصلت أثناء الإغلاق (ضمها يدويًا بعد إعادة الفتح أو تجاهلها).
   */
  function resolvePendingWhileClosed(card, recordIds, decision) {
    var pending = (card.closedPendingIds || []).slice();
    var ignored = (card.ignoredClosedRecordIds || []).slice();
    var idSet = Object.create(null);
    for (var i = 0; i < recordIds.length; i++) idSet[recordIds[i]] = true;

    pending = pending.filter(function (id) { return !idSet[id]; });
    if (decision === 'ignore') {
      for (var j = 0; j < recordIds.length; j++) {
        if (ignored.indexOf(recordIds[j]) === -1) ignored.push(recordIds[j]);
      }
    }
    return Object.assign({}, card, {
      closedPendingIds: pending,
      ignoredClosedRecordIds: ignored
    });
  }

  /**
   * مسح سجل عمليات الفتح والإغلاق: متاح للمدير فقط بعد تأكيد صريح.
   */
  function clearPackingLockLog(card, userCtx, confirmed) {
    if (!userCtx || userCtx.role !== 'admin') {
      return { ok: false, error: 'غير مصرّح: يستطيع المدير وحده مسح سجل الفتح والإغلاق.', card: card };
    }
    if (!confirmed) {
      return { ok: false, error: 'يجب تأكيد مسح السجل قبل التنفيذ.', card: card };
    }
    return {
      ok: true,
      card: Object.assign({}, card, {
        lockLog: []
      })
    };
  }

  /**
   * حذف بطاقة باكينج محددة بالكامل مع سجل الإغلاق الخاص بها فقط:
   * - يحذف بيانات الباكينج وسجل الإغلاق (close) المرتبط به.
   * - يحتفظ بسجل عمليات الفتح (reopen / open) كما هو في retainedPackingOpenLogs دون حذفه.
   * - ينظف المراجع اليتيمة (activeCardId وseenClosedAlerts الخاصة بهذه البطاقة).
   * - لا يحذف أي باكينج آخر ولا يغيّر سحب السيستم أو الموديلات أو عمليات التشغيل.
   */
  function deletePackingCard(workspaceOrState, cardId, options) {
    var opts = options || {};
    if (opts.simulateError) {
      return { ok: false, error: String(opts.simulateError) };
    }
    if (!workspaceOrState || !Array.isArray(workspaceOrState.packingCards)) {
      return { ok: false, error: 'بيانات مساحة العمل غير صالحة؛ تعذر تنفيذ حذف الباكينج.' };
    }
    if (!cardId) {
      return { ok: false, error: 'لم يتم تحديد بطاقة باكينج صالحة للحذف.' };
    }

    var cards = workspaceOrState.packingCards;
    var targetIdx = -1;
    for (var i = 0; i < cards.length; i++) {
      if (cards[i] && cards[i].cardId === cardId) {
        targetIdx = i;
        break;
      }
    }
    if (targetIdx === -1) {
      return { ok: false, error: 'بطاقة الباكينج المحددة غير موجودة أو حُذفت مسبقًا.' };
    }

    var targetCard = cards[targetIdx];
    var nowIso = opts.timestampIso || new Date().toISOString();
    var existingLogs = Array.isArray(targetCard.lockLog) ? targetCard.lockLog : [];
    var retainedOpenEntries = [];
    var removedCloseCount = 0;

    for (var li = 0; li < existingLogs.length; li++) {
      var lg = existingLogs[li];
      if (!lg) continue;
      if (lg.action === 'close') {
        removedCloseCount += 1;
      } else if (lg.action === 'reopen' || lg.action === 'open') {
        retainedOpenEntries.push(Object.assign({}, lg, {
          cardId: targetCard.cardId,
          shortCode: targetCard.shortCode,
          modelName: targetCard.modelName || targetCard.shortCode,
          templateType: targetCard.templateType,
          templateLabel: getTemplateLabel(targetCard.templateType),
          retainedFromDeletedCardAt: nowIso
        }));
      }
    }

    var prevRetained = Array.isArray(workspaceOrState.retainedPackingOpenLogs)
      ? workspaceOrState.retainedPackingOpenLogs.slice()
      : [];
    var nextRetained = prevRetained.concat(retainedOpenEntries);

    var nextCards = cards.filter(function (c) {
      return c && c.cardId !== cardId;
    });

    var nextActiveCardId = workspaceOrState.activeCardId;
    if (nextActiveCardId === cardId) {
      nextActiveCardId = nextCards[targetIdx]
        ? nextCards[targetIdx].cardId
        : (nextCards[0] ? nextCards[0].cardId : null);
    }

    var prevSeen = (workspaceOrState.seenClosedAlerts && typeof workspaceOrState.seenClosedAlerts === 'object')
      ? workspaceOrState.seenClosedAlerts
      : {};
    var nextSeen = {};
    var seenPrefix = String(cardId) + '|';
    Object.keys(prevSeen).forEach(function (k) {
      if (k.indexOf(seenPrefix) !== 0) nextSeen[k] = prevSeen[k];
    });

    return {
      ok: true,
      deletedCardId: targetCard.cardId,
      deletedShortCode: targetCard.shortCode,
      deletedModelName: targetCard.modelName || targetCard.shortCode,
      deletedTemplateType: targetCard.templateType,
      deletedTemplateLabel: getTemplateLabel(targetCard.templateType),
      removedCloseLogsCount: removedCloseCount,
      retainedOpenLogsCount: retainedOpenEntries.length,
      packingCards: nextCards,
      activeCardId: nextActiveCardId,
      seenClosedAlerts: nextSeen,
      retainedPackingOpenLogs: nextRetained
    };
  }

  /**
   * =============== نظام الحذف الشامل (انتقائي وجماعي ومسح كل البيانات) ===============
   */

  function deletePullRecordsByIds(workspaceOrState, targetIds) {
    var ws = workspaceOrState || {};
    var ids = Array.isArray(targetIds) ? targetIds.filter(Boolean) : [];
    if (ids.length === 0) {
      return { ok: false, error: 'لم يتم تحديد أي سجلات للحذف.' };
    }
    var idSet = Object.create(null);
    for (var i = 0; i < ids.length; i++) idSet[ids[i]] = true;

    var pulls = Array.isArray(ws.pulls) ? ws.pulls : [];
    var nextPulls = [];
    var deletedCount = 0;
    for (var pi = 0; pi < pulls.length; pi++) {
      var rec = pulls[pi];
      if (!rec) continue;
      if (idSet[rec.id]) {
        deletedCount += 1;
      } else {
        nextPulls.push(rec);
      }
    }
    if (deletedCount === 0) {
      return { ok: false, error: 'السجلات المحددة غير موجودة أو حُذفت مسبقًا.' };
    }

    var nextOpsDeleted = (Array.isArray(ws.opsDeletedRecordIds) ? ws.opsDeletedRecordIds : []).filter(function (id) {
      return !idSet[id];
    });

    var nextBatches = (Array.isArray(ws.postingBatches) ? ws.postingBatches : []).map(function (b) {
      if (!b) return b;
      var remIds = (b.recordIds || []).filter(function (id) { return !idSet[id]; });
      if (remIds.length === (b.recordIds || []).length) return b;
      return Object.assign({}, b, {
        recordIds: remIds,
        recordsCount: remIds.length
      });
    });

    var nextCards = (Array.isArray(ws.packingCards) ? ws.packingCards : []).map(function (c) {
      if (!c) return c;
      return Object.assign({}, c, {
        consumedRecordIds: (c.consumedRecordIds || []).filter(function (id) { return !idSet[id]; }),
        closedPendingIds: (c.closedPendingIds || []).filter(function (id) { return !idSet[id]; }),
        ignoredClosedRecordIds: (c.ignoredClosedRecordIds || []).filter(function (id) { return !idSet[id]; }),
        linkedKafaaRecordIds: (c.linkedKafaaRecordIds || []).filter(function (id) { return !idSet[id]; })
      });
    });

    return {
      ok: true,
      deletedCount: deletedCount,
      pulls: nextPulls,
      opsDeletedRecordIds: nextOpsDeleted,
      postingBatches: nextBatches,
      packingCards: nextCards
    };
  }

  function clearPullRecordsByScope(workspaceOrState, scope) {
    var ws = workspaceOrState || {};
    var pulls = Array.isArray(ws.pulls) ? ws.pulls : [];
    var targetIds = [];
    for (var i = 0; i < pulls.length; i++) {
      var r = pulls[i];
      if (!r || !r.id) continue;
      if (scope === 'pending' && r.postingStatus === 'pending') targetIds.push(r.id);
      else if (scope === 'posted' && isRecordPosted(r)) targetIds.push(r.id);
      else if (scope === 'all') targetIds.push(r.id);
    }
    if (targetIds.length === 0) {
      return { ok: false, error: 'لا توجد سجلات مطابقة في هذا النطاق لمسحها.' };
    }
    return deletePullRecordsByIds(ws, targetIds);
  }

  function deletePostingAuditEntries(workspaceOrState, entryIds, alsoRemoveBatches) {
    var ws = workspaceOrState || {};
    var logs = Array.isArray(ws.postingAuditLog) ? ws.postingAuditLog : [];
    var batches = Array.isArray(ws.postingBatches) ? ws.postingBatches : [];
    var isAll = entryIds === 'ALL';
    var idSet = Object.create(null);
    if (!isAll) {
      var list = Array.isArray(entryIds) ? entryIds.filter(Boolean) : [];
      if (list.length === 0) {
        return { ok: false, error: 'لم يتم تحديد أي قيود من سجل الترحيل والتراجع للحذف.' };
      }
      for (var i = 0; i < list.length; i++) idSet[list[i]] = true;
    }

    var removedBatchIds = Object.create(null);
    var nextLogs = [];
    var deletedCount = 0;
    for (var li = 0; li < logs.length; li++) {
      var lg = logs[li];
      if (!lg) continue;
      var lgKey = lg.id ? String(lg.id) : ('idx-' + li);
      if (isAll || idSet[lgKey] || (lg.id && idSet[lg.id])) {
        deletedCount += 1;
        if (lg.batchId) removedBatchIds[lg.batchId] = true;
      } else {
        nextLogs.push(lg);
      }
    }
    if (deletedCount === 0) {
      return { ok: false, error: 'لم يُعثر على القيود المحددة في سجل الترحيل.' };
    }

    var nextBatches = batches;
    if (alsoRemoveBatches !== false) {
      if (isAll) {
        nextBatches = [];
      } else {
        nextBatches = batches.filter(function (b) { return b && !removedBatchIds[b.batchId]; });
      }
    }

    return {
      ok: true,
      deletedCount: deletedCount,
      postingAuditLog: nextLogs,
      postingBatches: nextBatches
    };
  }

  function deleteMultiplePackingCards(workspaceOrState, cardIds, options) {
    var ws = workspaceOrState || {};
    var opts = options || {};
    var cards = Array.isArray(ws.packingCards) ? ws.packingCards : [];
    var ids = cardIds === 'ALL'
      ? cards.map(function (c) { return c.cardId; }).filter(Boolean)
      : (Array.isArray(cardIds) ? cardIds.filter(Boolean) : []);
    if (ids.length === 0) {
      return { ok: false, error: 'لم يتم تحديد أي بطاقات باكينج للحذف.' };
    }

    var working = Object.assign({}, ws);
    var deletedCount = 0;
    var removedCloseLogsCount = 0;
    var retainedOpenLogsCount = 0;
    for (var i = 0; i < ids.length; i++) {
      var res = deletePackingCard(working, ids[i], opts);
      if (res.ok) {
        working.packingCards = res.packingCards;
        working.activeCardId = res.activeCardId;
        working.seenClosedAlerts = res.seenClosedAlerts;
        if (!opts.discardLockLogs) {
          working.retainedPackingOpenLogs = res.retainedPackingOpenLogs;
          retainedOpenLogsCount += res.retainedOpenLogsCount;
        }
        removedCloseLogsCount += res.removedCloseLogsCount;
        deletedCount += 1;
      }
    }
    if (deletedCount === 0) {
      return { ok: false, error: 'تعذر حذف البطاقات المحددة أو غير موجودة.' };
    }
    return {
      ok: true,
      deletedCount: deletedCount,
      removedCloseLogsCount: removedCloseLogsCount,
      retainedOpenLogsCount: retainedOpenLogsCount,
      packingCards: working.packingCards,
      activeCardId: working.activeCardId,
      seenClosedAlerts: working.seenClosedAlerts,
      retainedPackingOpenLogs: working.retainedPackingOpenLogs || []
    };
  }

  function deletePackingCardLockLogs(card, logIds) {
    if (!card) return { ok: false, error: 'البطاقة غير محددة.' };
    var existing = Array.isArray(card.lockLog) ? card.lockLog : [];
    if (logIds === 'ALL') {
      return {
        ok: true,
        deletedCount: existing.length,
        card: Object.assign({}, card, { lockLog: [] })
      };
    }
    var list = Array.isArray(logIds) ? logIds.filter(Boolean) : [];
    if (list.length === 0) {
      return { ok: false, error: 'لم يتم تحديد أي سجل فتح/إغلاق للحذف.' };
    }
    var set = Object.create(null);
    for (var i = 0; i < list.length; i++) set[list[i]] = true;
    var next = existing.filter(function (lg, idx) {
      if (!lg) return false;
      var k = lg.id ? String(lg.id) : ('idx-' + idx);
      return !set[k] && !(lg.id && set[lg.id]);
    });
    return {
      ok: true,
      deletedCount: existing.length - next.length,
      card: Object.assign({}, card, { lockLog: next })
    };
  }

  function deleteRetainedOpenLogs(logsArray, targetKeys) {
    var existing = Array.isArray(logsArray) ? logsArray : [];
    if (targetKeys === 'ALL') {
      return { ok: true, deletedCount: existing.length, retainedPackingOpenLogs: [] };
    }
    var keys = Array.isArray(targetKeys) ? targetKeys.filter(Boolean) : [];
    if (keys.length === 0) {
      return { ok: false, error: 'لم يتم تحديد أي قيود من سجل عمليات الفتح.' };
    }
    var set = Object.create(null);
    for (var i = 0; i < keys.length; i++) set[keys[i]] = true;
    var next = existing.filter(function (lg, idx) {
      var k = (lg && lg.id) ? String(lg.id) : ('idx-' + idx);
      return !set[k];
    });
    return {
      ok: true,
      deletedCount: existing.length - next.length,
      retainedPackingOpenLogs: next
    };
  }

  function deletePackingColorRows(card, enrichedRecords, colors, userCtx, timestampIso, registryOrWorkspace) {
    var list = Array.isArray(colors) ? colors.filter(Boolean) : [];
    if (!card || list.length === 0) {
      return { ok: false, error: 'لم يتم تحديد أي صفوف للحذف من الباكينج.', card: card };
    }
    var curr = card;
    var deletedCount = 0;
    for (var i = 0; i < list.length; i++) {
      var res = deletePackingColorRow(curr, enrichedRecords, list[i], userCtx, timestampIso, registryOrWorkspace);
      if (res.ok) {
        curr = res.card;
        deletedCount += 1;
      }
    }
    if (deletedCount === 0) {
      return { ok: false, error: 'تعذر حذف الصفوف المحددة.', card: card };
    }
    return { ok: true, deletedCount: deletedCount, card: curr };
  }

  function deleteManualPackingItemsBatch(card, itemIds, userCtx, timestampIso) {
    var list = Array.isArray(itemIds) ? itemIds.filter(Boolean) : [];
    if (!card || list.length === 0) {
      return { ok: false, error: 'لم يتم تحديد بنود يدوية للحذف.', card: card };
    }
    var curr = card;
    var deletedCount = 0;
    for (var i = 0; i < list.length; i++) {
      var res = deleteManualPackingItem(curr, list[i], userCtx, timestampIso);
      if (res.ok) {
        curr = res.card;
        deletedCount += 1;
      }
    }
    return deletedCount > 0
      ? { ok: true, deletedCount: deletedCount, card: curr }
      : { ok: false, error: 'تعذر حذف البنود اليدوية المحددة.', card: card };
  }

  function clearPackingCardImages(card, registryOrWorkspace, userCtx, timestampIso) {
    if (!card) return { ok: false, error: 'بطاقة الباكينج غير محددة.' };
    var curr = card;
    var r1 = removePackingCardCustomImage(curr, 'cuttingOrder', userCtx, registryOrWorkspace, timestampIso);
    if (r1.ok) curr = r1.card;
    var r2 = removePackingCardCustomImage(curr, 'modelPhoto', userCtx, registryOrWorkspace, timestampIso);
    if (r2.ok) curr = r2.card;
    return { ok: true, card: curr };
  }

  function deleteModelRegistryEntries(workspaceOrState, targets) {
    var ws = workspaceOrState || {};
    var shortages = Array.isArray(ws.shortageModels) ? ws.shortageModels.slice() : [];
    var completed = Array.isArray(ws.completedModels) ? ws.completedModels.slice() : [];

    if (targets === 'ALL') {
      return {
        ok: true,
        deletedCount: shortages.length + completed.length,
        shortageModels: [],
        completedModels: []
      };
    }

    var list = Array.isArray(targets) ? targets : [];
    if (list.length === 0) {
      return { ok: false, error: 'لم يتم تحديد أي موديلات للحذف.' };
    }
    var rmShort = Object.create(null);
    var rmComp = Object.create(null);
    for (var i = 0; i < list.length; i++) {
      var t = list[i];
      if (!t || !t.shortCode) continue;
      var sc = cleanSpaces(toWesternDigits(t.shortCode));
      if (t.listKey === 'shortageModels') rmShort[sc] = true;
      else if (t.listKey === 'completedModels') rmComp[sc] = true;
    }

    var nextShort = shortages.filter(function (m) {
      return !rmShort[cleanSpaces(toWesternDigits(m && m.shortCode))];
    });
    var nextComp = completed.filter(function (m) {
      return !rmComp[cleanSpaces(toWesternDigits(m && m.shortCode))];
    });
    var deletedCount = (shortages.length - nextShort.length) + (completed.length - nextComp.length);
    return deletedCount > 0
      ? { ok: true, deletedCount: deletedCount, shortageModels: nextShort, completedModels: nextComp }
      : { ok: false, error: 'الموديلات المحددة غير موجودة في القائمتين.' };
  }

  function createEmptyWorkspaceState() {
    return {
      pulls: [],
      packingCards: [],
      shortageModels: [],
      completedModels: [],
      postingBatches: [],
      postingAuditLog: [],
      opsDeletedRecordIds: [],
      seenClosedAlerts: {},
      retainedPackingOpenLogs: [],
      activeCardId: null
    };
  }

  function clearAllProgramDataState(userCtx, timestampIso) {
    return {
      wipedClean: true,
      wipedAt: timestampIso || new Date().toISOString(),
      activeWorkspace: 'demo',
      activeTab: 'pulls',
      user: userCtx ? Object.assign({}, userCtx) : { name: 'محمد أشرف', role: 'admin' },
      workspaces: {
        demo: createEmptyWorkspaceState(),
        excel: createEmptyWorkspaceState()
      }
    };
  }

  /**
   * =============== صور إذن القص والموديل للباكينج وقواعد الوراثة والتخصيص ===============
   */

  var PACKING_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
  var PACKING_IMAGE_ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

  function getPackingImageSlotLabel(slot) {
    return slot === 'cuttingOrder' ? 'صورة إذن القص' : 'صورة الموديل';
  }

  function validatePackingImageFileSpec(spec) {
    if (!spec || typeof spec !== 'object') {
      return { ok: false, error: 'بيانات الصورة غير صالحة.' };
    }
    var mime = cleanSpaces(String(spec.mimeType || '')).toLowerCase();
    if (mime === 'image/jpg') mime = 'image/jpeg';
    if (PACKING_IMAGE_ALLOWED_TYPES.indexOf(mime) === -1) {
      return { ok: false, error: 'نوع الصورة غير مدعوم. الأنواع المسموح بها هي: JPG أو PNG أو WebP فقط.' };
    }
    var sizeBytes = Number(spec.sizeBytes);
    if (!isFinite(sizeBytes) || sizeBytes <= 0) {
      return { ok: false, error: 'الملف فارغ أو تالف ولا يحتوي على بيانات صورة صالحة.' };
    }
    if (sizeBytes > PACKING_IMAGE_MAX_BYTES) {
      var mb = (sizeBytes / (1024 * 1024)).toFixed(2);
      return { ok: false, error: 'حجم الصورة (' + mb + ' ميجابايت) يتجاوز الحد الأقصى المسموح به (5 ميجابايت).' };
    }
    var urlStr = String(spec.url || '');
    if (urlStr && (/^blob:/i.test(urlStr) || /^[a-zA-Z]:\\/.test(urlStr) || /fakepath/i.test(urlStr))) {
      return { ok: false, error: 'يُمنع حفظ روابط مؤقتة (blob:) أو مسارات جهاز غير قابلة للاسترجاع.' };
    }
    var dataUrlStr = String(spec.dataUrl || '');
    if (dataUrlStr && !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(dataUrlStr)) {
      return { ok: false, error: 'صيغة بيانات الصورة غير صالحة.' };
    }
    if (!urlStr && !dataUrlStr && !spec.mediaId) {
      return { ok: false, error: 'لا يوجد مصدر حفظ دائم للصورة.' };
    }
    return { ok: true, mimeType: mime };
  }

  function findModelRegistryEntry(registryOrWorkspace, shortCodeRaw) {
    var code = cleanSpaces(toWesternDigits(shortCodeRaw || ''));
    var reg = registryOrWorkspace || {};
    var lists = [
      { key: 'shortageModels', listType: 'shortage', listLabel: 'نواقص الموديلات' },
      { key: 'completedModels', listType: 'completed', listLabel: 'موديلات مكتملة' }
    ];
    for (var i = 0; i < lists.length; i++) {
      var arr = Array.isArray(reg[lists[i].key]) ? reg[lists[i].key] : [];
      for (var j = 0; j < arr.length; j++) {
        var entryCode = cleanSpaces(toWesternDigits((arr[j] && arr[j].shortCode) || ''));
        if (entryCode && entryCode === code) {
          return {
            found: true,
            listKey: lists[i].key,
            listType: lists[i].listType,
            listLabel: lists[i].listLabel,
            index: j,
            entry: arr[j]
          };
        }
      }
    }
    return { found: false, listKey: null, listType: null, listLabel: '', index: -1, entry: null };
  }

  function resolvePackingCardImageSlot(card, slot, registryOrWorkspace) {
    var slotLabel = getPackingImageSlotLabel(slot);
    var sc = card ? cleanSpaces(toWesternDigits(card.shortCode || '')) : '';
    var regHit = sc ? findModelRegistryEntry(registryOrWorkspace, sc) : { found: false, listLabel: '', entry: null };
    var inheritedImg = (regHit.found && regHit.entry && regHit.entry.images && regHit.entry.images[slot])
      ? regHit.entry.images[slot]
      : null;

    var customMap = (card && card.customImages && typeof card.customImages === 'object') ? card.customImages : {};
    var customEntry = customMap[slot] || null;

    if (customEntry && customEntry.suppressed) {
      return {
        slot: slot,
        slotLabel: slotLabel,
        mode: 'removed',
        hasImage: false,
        image: null,
        inheritedSourceImage: inheritedImg,
        inheritedFromLabel: regHit.found ? regHit.listLabel : '',
        statusLabel: 'تم إزالة الصورة من هذا الباكينج فقط',
        canRestoreInherited: !!inheritedImg
      };
    }

    if (customEntry && (customEntry.image || customEntry.url || customEntry.mediaId || customEntry.dataUrl)) {
      var customImg = customEntry.image ? customEntry.image : customEntry;
      return {
        slot: slot,
        slotLabel: slotLabel,
        mode: 'custom',
        hasImage: true,
        image: customImg,
        inheritedSourceImage: inheritedImg,
        inheritedFromLabel: regHit.found ? regHit.listLabel : '',
        statusLabel: customImg.sourceOrigin === 'camera'
          ? 'مضافة خصيصًا للباكينج (تصوير بالكاميرا)'
          : 'مضافة خصيصًا للباكينج',
        canRestoreInherited: !!inheritedImg
      };
    }

    if (inheritedImg) {
      return {
        slot: slot,
        slotLabel: slotLabel,
        mode: 'inherited',
        hasImage: true,
        image: inheritedImg,
        inheritedSourceImage: inheritedImg,
        inheritedFromLabel: regHit.listLabel,
        statusLabel: 'موروثة من بطاقة الموديل (' + regHit.listLabel + ')',
        canRestoreInherited: false
      };
    }

    return {
      slot: slot,
      slotLabel: slotLabel,
      mode: 'empty',
      hasImage: false,
      image: null,
      inheritedSourceImage: null,
      inheritedFromLabel: regHit.found ? regHit.listLabel : '',
      statusLabel: 'لا توجد صورة في بطاقة الموديل — يمكنك الإضافة مباشرة لهذا الباكينج',
      canRestoreInherited: false
    };
  }

  function resolvePackingCardImages(card, registryOrWorkspace) {
    return {
      cuttingOrder: resolvePackingCardImageSlot(card, 'cuttingOrder', registryOrWorkspace),
      modelPhoto: resolvePackingCardImageSlot(card, 'modelPhoto', registryOrWorkspace)
    };
  }

  function normalizeStoredImagePayload(imagePayload, userCtx, timestampIso) {
    var user = (userCtx && userCtx.name && cleanSpaces(userCtx.name)) || 'مستخدم محلي';
    var nowIso = timestampIso || new Date().toISOString();
    var v = validatePackingImageFileSpec(imagePayload);
    if (!v.ok) return v;
    return {
      ok: true,
      payload: {
        mediaId: String(imagePayload.mediaId || ('img-' + Date.now())),
        url: String(imagePayload.url || ''),
        fileName: cleanSpaces(imagePayload.fileName || 'image') || 'image',
        mimeType: v.mimeType,
        sizeBytes: Number(imagePayload.sizeBytes) || 0,
        width: Number(imagePayload.width) || 0,
        height: Number(imagePayload.height) || 0,
        sourceOrigin: imagePayload.sourceOrigin === 'camera'
          ? 'camera'
          : (imagePayload.sourceOrigin === 'model_card' ? 'model_card' : 'device'),
        updatedAt: nowIso,
        updatedBy: user
      }
    };
  }

  function setPackingCardCustomImage(card, slot, imagePayload, userCtx, timestampIso) {
    if (!card || (slot !== 'cuttingOrder' && slot !== 'modelPhoto')) {
      return { ok: false, error: 'بطاقة الباكينج أو خانة الصورة غير صالحة.' };
    }
    var norm = normalizeStoredImagePayload(imagePayload, userCtx, timestampIso);
    if (!norm.ok) return norm;
    var nextCustom = Object.assign({}, card.customImages || {});
    nextCustom[slot] = {
      image: norm.payload,
      updatedAt: norm.payload.updatedAt,
      updatedBy: norm.payload.updatedBy
    };
    return {
      ok: true,
      card: Object.assign({}, card, { customImages: nextCustom })
    };
  }

  function removePackingCardCustomImage(card, slot, userCtx, registryOrWorkspace, timestampIso) {
    if (!card || (slot !== 'cuttingOrder' && slot !== 'modelPhoto')) {
      return { ok: false, error: 'بطاقة الباكينج أو خانة الصورة غير صالحة.' };
    }
    var user = (userCtx && userCtx.name && cleanSpaces(userCtx.name)) || 'مستخدم محلي';
    var nowIso = timestampIso || new Date().toISOString();
    var sc = cleanSpaces(toWesternDigits(card.shortCode || ''));
    var regHit = sc ? findModelRegistryEntry(registryOrWorkspace, sc) : { found: false, entry: null };
    var hasModelImg = !!(regHit.found && regHit.entry && regHit.entry.images && regHit.entry.images[slot]);
    var nextCustom = Object.assign({}, card.customImages || {});
    if (hasModelImg) {
      nextCustom[slot] = { suppressed: true, updatedAt: nowIso, updatedBy: user };
    } else {
      delete nextCustom[slot];
    }
    return {
      ok: true,
      card: Object.assign({}, card, { customImages: nextCustom })
    };
  }

  function restorePackingCardInheritedImage(card, slot) {
    if (!card || (slot !== 'cuttingOrder' && slot !== 'modelPhoto')) {
      return { ok: false, error: 'بطاقة الباكينج أو خانة الصورة غير صالحة.' };
    }
    var nextCustom = Object.assign({}, card.customImages || {});
    delete nextCustom[slot];
    return {
      ok: true,
      card: Object.assign({}, card, { customImages: nextCustom })
    };
  }

  function setModelRegistryImage(workspace, shortCodeRaw, slot, imagePayload, userCtx, timestampIso) {
    if (!workspace || (slot !== 'cuttingOrder' && slot !== 'modelPhoto')) {
      return { ok: false, error: 'بيانات الموديل أو خانة الصورة غير صالحة.' };
    }
    var hit = findModelRegistryEntry(workspace, shortCodeRaw);
    if (!hit.found) {
      return { ok: false, error: 'رقم الموديل غير موجود في «نواقص الموديلات» أو «موديلات مكتملة».' };
    }
    var norm = normalizeStoredImagePayload(Object.assign({}, imagePayload, {
      sourceOrigin: (imagePayload && imagePayload.sourceOrigin) || 'model_card'
    }), userCtx, timestampIso);
    if (!norm.ok) return norm;
    var nextList = (workspace[hit.listKey] || []).slice();
    var currEntry = Object.assign({}, nextList[hit.index]);
    var nextImages = Object.assign({}, currEntry.images || { cuttingOrder: null, modelPhoto: null });
    nextImages[slot] = norm.payload;
    currEntry.images = nextImages;
    nextList[hit.index] = currEntry;
    var patch = {};
    patch[hit.listKey] = nextList;
    return Object.assign({ ok: true, listKey: hit.listKey, entry: currEntry }, patch);
  }

  function removeModelRegistryImage(workspace, shortCodeRaw, slot) {
    if (!workspace || (slot !== 'cuttingOrder' && slot !== 'modelPhoto')) {
      return { ok: false, error: 'بيانات الموديل أو خانة الصورة غير صالحة.' };
    }
    var hit = findModelRegistryEntry(workspace, shortCodeRaw);
    if (!hit.found) {
      return { ok: false, error: 'رقم الموديل غير موجود في «نواقص الموديلات» أو «موديلات مكتملة».' };
    }
    var nextList = (workspace[hit.listKey] || []).slice();
    var currEntry = Object.assign({}, nextList[hit.index]);
    var nextImages = Object.assign({}, currEntry.images || { cuttingOrder: null, modelPhoto: null });
    nextImages[slot] = null;
    currEntry.images = nextImages;
    nextList[hit.index] = currEntry;
    var patch = {};
    patch[hit.listKey] = nextList;
    return Object.assign({ ok: true, listKey: hit.listKey, entry: currEntry }, patch);
  }

  /**
   * =============== التعديل اليدوي الكامل للباكينج (طبقة معزولة لكل بطاقة) ===============
   */

  function appendManualLogEntry(me, userCtx, actionLabel, summary, nowIso) {
    var user = (userCtx && userCtx.name && cleanSpaces(userCtx.name)) || 'مستخدم محلي';
    me.manualLog = (me.manualLog || []).concat([{
      id: 'mlog-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      at: nowIso || new Date().toISOString(),
      userName: user,
      actionLabel: actionLabel,
      summary: summary
    }]);
  }

  function addManualPackingItem(card, itemSpec, userCtx, timestampIso) {
    var spec = itemSpec || {};
    var clr = normalizeColorPreserveMeaning(spec.color);
    if (!clr) return { ok: false, error: 'يرجى إدخال اللون للبند الجديد.' };
    var cat = spec.categoryKey || 'theri';
    if (['theri', 'broken', 'kafaa', 'grade'].indexOf(cat) === -1) {
      return { ok: false, error: 'تصنيف البند غير صالح.' };
    }
    var qty = Math.max(0, Number(toWesternDigits(spec.qty)) || 0);
    if (qty <= 0) return { ok: false, error: 'يجب أن تكون الكمية أكبر من صفر.' };

    var pieceRole = spec.pieceRole || (card.templateType === 'tranj' ? (cat === 'theri' ? 'tranj_full' : 'tranj_shirt') : 'single');
    var nowIso = timestampIso || new Date().toISOString();
    var me = ensureCardManualEdits(card);

    var newItem = {
      id: 'mi-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      color: clr,
      categoryKey: cat,
      pieceRole: pieceRole,
      qty: qty,
      note: cleanSpaces(spec.note || ''),
      updatedAt: nowIso,
      updatedBy: (userCtx && userCtx.name && cleanSpaces(userCtx.name)) || 'مستخدم محلي'
    };
    me.manualItems.push(newItem);
    if (me.deletedColors[clr]) delete me.deletedColors[clr];

    var nextTargets = Object.assign({}, card.colorTargets || {});
    if (spec.targetUnits != null && String(spec.targetUnits).trim() !== '') {
      nextTargets[clr] = Math.max(0, Number(toWesternDigits(spec.targetUnits)) || 0);
    }

    appendManualLogEntry(me, userCtx, 'إضافة بند يدوي', clr + ' — ' + cat + ': ' + qty, nowIso);
    return {
      ok: true,
      item: newItem,
      card: Object.assign({}, card, { colorTargets: nextTargets, manualEdits: me })
    };
  }

  function updateManualPackingItem(card, itemId, patch, userCtx, timestampIso) {
    var me = ensureCardManualEdits(card);
    var idx = me.manualItems.findIndex(function (it) { return it.id === itemId; });
    if (idx === -1) return { ok: false, error: 'البند اليدوي غير موجود.' };
    var p = patch || {};
    var prev = me.manualItems[idx];
    var nextClr = p.color != null ? normalizeColorPreserveMeaning(p.color) : prev.color;
    var nextCat = p.categoryKey || prev.categoryKey;
    var nextRole = p.pieceRole || prev.pieceRole;
    var nextQty = p.qty != null ? Math.max(0, Number(toWesternDigits(p.qty)) || 0) : prev.qty;
    var nowIso = timestampIso || new Date().toISOString();

    if (!nextClr || nextQty <= 0) {
      return { ok: false, error: 'يرجى إدخال لون وكمية صالحة للبند.' };
    }
    if (me.deletedColors[nextClr]) delete me.deletedColors[nextClr];

    me.manualItems[idx] = Object.assign({}, prev, {
      color: nextClr,
      categoryKey: nextCat,
      pieceRole: nextRole,
      qty: nextQty,
      note: p.note != null ? cleanSpaces(p.note) : prev.note,
      updatedAt: nowIso,
      updatedBy: (userCtx && userCtx.name && cleanSpaces(userCtx.name)) || 'مستخدم محلي'
    });
    appendManualLogEntry(me, userCtx, 'تعديل بند يدوي', prev.color + ' ← ' + nextClr + ' (' + nextCat + ': ' + nextQty + ')', nowIso);

    return { ok: true, card: Object.assign({}, card, { manualEdits: me }) };
  }

  function deleteManualPackingItem(card, itemId, userCtx, timestampIso) {
    var me = ensureCardManualEdits(card);
    var idx = me.manualItems.findIndex(function (it) { return it.id === itemId; });
    if (idx === -1) return { ok: false, error: 'البند اليدوي غير موجود.' };
    var removed = me.manualItems.splice(idx, 1)[0];
    var nowIso = timestampIso || new Date().toISOString();
    appendManualLogEntry(me, userCtx, 'حذف بند يدوي', removed.color + ' (' + removed.categoryKey + ': ' + removed.qty + ')', nowIso);
    return { ok: true, card: Object.assign({}, card, { manualEdits: me }) };
  }

  function sumManualItemsForColor(manualItems, color, templateType) {
    var b = createEmptyBucket(color, 0);
    for (var i = 0; i < (manualItems || []).length; i++) {
      if (normalizeColorPreserveMeaning(manualItems[i].color) === color) {
        addManualItemIntoBucket(b, manualItems[i], templateType);
      }
    }
    return b;
  }

  function computeAutoStateWithoutManualOverlay(card, enrichedRecords, registryOrWorkspace) {
    var stripped = Object.assign({}, card, { manualEdits: createDefaultManualEdits() });
    return computePackingCardState(stripped, enrichedRecords, registryOrWorkspace);
  }

  function editPackingColorRow(card, enrichedRecords, rowEditSpec, userCtx, timestampIso, registryOrWorkspace) {
    var spec = rowEditSpec || {};
    var oldClr = normalizeColorPreserveMeaning(spec.oldColor);
    var newClr = normalizeColorPreserveMeaning(spec.newColor || spec.oldColor);
    if (!oldClr || !newClr) {
      return { ok: false, error: 'يرجى تحديد لون صحيح.' };
    }
    var nowIso = timestampIso || new Date().toISOString();
    var me = ensureCardManualEdits(card);
    var nextTargets = Object.assign({}, card.colorTargets || {});
    var autoState = computeAutoStateWithoutManualOverlay(card, enrichedRecords, registryOrWorkspace);
    var autoBuckets = autoState.liveBucketsSnapshot || {};
    var desired = spec.fields || {};

    if (oldClr !== newClr) {
      // نقل أي بنود يدوية من اللون القديم للجديد، وحجب الكميات التلقائية القديمة، وإلغاء حذف الجديد إن وجد
      for (var mi = 0; mi < me.manualItems.length; mi++) {
        if (normalizeColorPreserveMeaning(me.manualItems[mi].color) === oldClr) {
          me.manualItems[mi].color = newClr;
        }
      }
      var oldAutoB = autoBuckets[oldClr];
      if (oldAutoB && hasAnyNonZeroField(oldAutoB)) {
        me.deletedColors[oldClr] = {
          deletedAt: nowIso,
          suppressedAuto: cloneBucketNums(oldAutoB)
        };
      }
      delete me.colorDeltas[oldClr];
      delete nextTargets[oldClr];
      if (me.deletedColors[newClr]) delete me.deletedColors[newClr];
    }

    if (me.deletedColors[newClr]) delete me.deletedColors[newClr];
    if (spec.targetUnits != null) {
      nextTargets[newClr] = Math.max(0, Number(toWesternDigits(spec.targetUnits)) || 0);
    }

    var baseNewAuto = autoBuckets[newClr] || createEmptyBucket(newClr, 0);
    var baseManualSum = sumManualItemsForColor(me.manualItems, newClr, card.templateType);
    var deltaObj = {};
    for (var fi = 0; fi < BUCKET_NUM_FIELDS.length; fi++) {
      var fld = BUCKET_NUM_FIELDS[fi];
      if (desired[fld] == null) continue;
      var targetVal = Math.max(0, Number(toWesternDigits(desired[fld])) || 0);
      var baseVal = (Number(baseNewAuto[fld]) || 0) + (Number(baseManualSum[fld]) || 0);
      var delta = targetVal - baseVal;
      if (delta !== 0) deltaObj[fld] = delta;
    }
    if (Object.keys(deltaObj).length > 0) {
      me.colorDeltas[newClr] = deltaObj;
    } else {
      delete me.colorDeltas[newClr];
    }

    appendManualLogEntry(
      me, userCtx,
      oldClr === newClr ? 'تعديل صف/كميات/تصنيف' : 'تعديل لون وكميات',
      oldClr + (oldClr !== newClr ? ' ← ' + newClr : ''),
      nowIso
    );

    return {
      ok: true,
      card: Object.assign({}, card, { colorTargets: nextTargets, manualEdits: me })
    };
  }

  function deletePackingColorRow(card, enrichedRecords, colorToDelete, userCtx, timestampIso, registryOrWorkspace) {
    var clr = normalizeColorPreserveMeaning(colorToDelete);
    if (!clr) return { ok: false, error: 'اللون غير محدد.' };
    var nowIso = timestampIso || new Date().toISOString();
    var me = ensureCardManualEdits(card);
    var autoState = computeAutoStateWithoutManualOverlay(card, enrichedRecords, registryOrWorkspace);
    var autoBucket = (autoState.liveBucketsSnapshot || {})[clr];

    me.manualItems = me.manualItems.filter(function (it) {
      return normalizeColorPreserveMeaning(it.color) !== clr;
    });
    delete me.colorDeltas[clr];

    if (autoBucket && hasAnyNonZeroField(autoBucket)) {
      me.deletedColors[clr] = {
        deletedAt: nowIso,
        deletedBy: (userCtx && userCtx.name && cleanSpaces(userCtx.name)) || 'مستخدم محلي',
        suppressedAuto: cloneBucketNums(autoBucket)
      };
    } else {
      me.deletedColors[clr] = {
        deletedAt: nowIso,
        deletedBy: (userCtx && userCtx.name && cleanSpaces(userCtx.name)) || 'مستخدم محلي',
        suppressedAuto: createEmptyBucket(clr, 0)
      };
    }

    var nextTargets = Object.assign({}, card.colorTargets || {});
    delete nextTargets[clr];
    appendManualLogEntry(me, userCtx, 'حذف بند/لون من الباكينج', clr, nowIso);

    return {
      ok: true,
      card: Object.assign({}, card, { colorTargets: nextTargets, manualEdits: me })
    };
  }

  function updatePackingCardDetails(card, metaPatch, userCtx, timestampIso) {
    var p = metaPatch || {};
    var nowIso = timestampIso || new Date().toISOString();
    var me = ensureCardManualEdits(card);
    var allowedFields = ['modelName', 'runNumber', 'factory', 'brand', 'sizeRange', 'ratio', 'fabric', 'season', 'notes'];
    var updates = {};
    var changedLabels = [];

    for (var i = 0; i < allowedFields.length; i++) {
      var fld = allowedFields[i];
      if (!Object.prototype.hasOwnProperty.call(p, fld)) continue;
      var val = fld === 'ratio' ? parseCardRatio(p[fld]) : String(p[fld] == null ? '' : p[fld]);
      if (card[fld] !== val) {
        updates[fld] = val;
        changedLabels.push(fld);
      }
    }

    if (changedLabels.length > 0) {
      appendManualLogEntry(me, userCtx, 'تعديل تفاصيل الباكينج', 'الحقول: ' + changedLabels.join('، '), nowIso);
    }

    return {
      ok: true,
      card: Object.assign({}, card, updates, { manualEdits: me })
    };
  }

  /**
   * =============== نظام «ترحيل الشغل» و«إلغاء آخر ترحيل» ===============
   */

  function toLocalDateKey(isoOrDate) {
    var d = isoOrDate ? new Date(isoOrDate) : new Date();
    if (isNaN(d.getTime())) d = new Date();
    try {
      if (typeof Intl !== 'undefined' && Intl.DateTimeFormat) {
        var fmt = new Intl.DateTimeFormat('en-US', {
          timeZone: 'Africa/Cairo',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit'
        });
        if (typeof fmt.formatToParts === 'function') {
          var parts = fmt.formatToParts(d);
          var cy = '', cm = '', cd = '';
          for (var pi = 0; pi < parts.length; pi++) {
            if (parts[pi].type === 'year') cy = parts[pi].value;
            else if (parts[pi].type === 'month') cm = parts[pi].value;
            else if (parts[pi].type === 'day') cd = parts[pi].value;
          }
          if (cy && cm && cd) {
            return toWesternDigits(cy + '-' + cm + '-' + cd);
          }
        }
      }
    } catch (_) {}
    var y = d.getFullYear();
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  }

  function isRecordPosted(record) {
    return !!(record && (!record.postingStatus || record.postingStatus === 'posted'));
  }

  function getPendingDailyPulls(records) {
    return (records || []).filter(function (r) { return r && r.postingStatus === 'pending'; });
  }

  function getPostedPulls(records) {
    return (records || []).filter(isRecordPosted);
  }

  /**
   * مسح السجلات غير المُرحّلة فقط من قائمة السحب اليومية (postingStatus === 'pending'):
   * - يُبقي جميع السجلات التي سبق ترحيلها دون أي مساس.
   * - لا يعدّل postingBatches أو postingAuditLog أو إنتاج التشغيل أو الباكينج أو بيانات Excel.
   */
  function clearPendingDailyPulls(existingPulls) {
    var pulls = Array.isArray(existingPulls) ? existingPulls : [];
    var pending = [];
    var retained = [];
    var clearedQtySum = 0;
    var clearedPiecesSum = 0;

    for (var i = 0; i < pulls.length; i++) {
      var r = pulls[i];
      if (!r) continue;
      if (r.postingStatus === 'pending') {
        pending.push(r);
        clearedQtySum += Number(r.qty) || 0;
        clearedPiecesSum += Number(r.totalPieces) || 0;
      } else {
        retained.push(r);
      }
    }

    if (pending.length === 0) {
      return {
        ok: false,
        error: 'لا توجد سجلات غير مُرحّلة في قائمة السحب اليومية لمسحها.',
        clearedCount: 0,
        clearedQtySum: 0,
        clearedPiecesSum: 0,
        clearedUnifiedTotal: 0,
        pulls: pulls
      };
    }

    var enrichedPending = enrichPullRecords(pending);
    var clearedUnifiedTotal = summarizePullRecordsTotal(enrichedPending).totalUnified;

    return {
      ok: true,
      clearedCount: pending.length,
      clearedQtySum: clearedQtySum,
      clearedPiecesSum: clearedPiecesSum,
      clearedUnifiedTotal: clearedUnifiedTotal,
      retainedCount: retained.length,
      pulls: retained
    };
  }

  function previewPostingBatch(workspaceOrState, selectedRecordIds) {
    var ws = workspaceOrState || {};
    var pulls = ws.pulls || [];
    var batches = ws.postingBatches || [];
    var activePostedIds = Object.create(null);
    for (var bi = 0; bi < batches.length; bi++) {
      if (batches[bi].status === 'posted') {
        var rids = batches[bi].recordIds || [];
        for (var ri = 0; ri < rids.length; ri++) activePostedIds[rids[ri]] = true;
      }
    }

    var rawPending = getPendingDailyPulls(pulls);
    var hasSelectionFilter = Array.isArray(selectedRecordIds);
    var selectedIdSet = null;
    if (hasSelectionFilter) {
      selectedIdSet = Object.create(null);
      for (var si = 0; si < selectedRecordIds.length; si++) {
        if (selectedRecordIds[si]) selectedIdSet[String(selectedRecordIds[si])] = true;
      }
    }

    var alreadyPostedSkippedCount = 0;
    var eligibleRaw = [];
    for (var i = 0; i < rawPending.length; i++) {
      var pr = rawPending[i];
      if (hasSelectionFilter && !selectedIdSet[pr.id]) continue;
      if (activePostedIds[pr.id]) alreadyPostedSkippedCount += 1;
      else eligibleRaw.push(pr);
    }

    if (hasSelectionFilter && eligibleRaw.length === 0) {
      for (var pi = 0; pi < pulls.length; pi++) {
        if (pulls[pi] && selectedIdSet[pulls[pi].id] && isRecordPosted(pulls[pi])) {
          alreadyPostedSkippedCount += 1;
        }
      }
    }

    var enriched = enrichPullRecords(eligibleRaw);
    var reg = {
      shortageModels: ws.shortageModels || [],
      completedModels: ws.completedModels || [],
      packingCards: ws.packingCards || []
    };

    var qtySum = 0;
    var totalPieces = 0;
    var totalUnified = 0;
    var byCategory = { theri: 0, broken: 0, kafaa: 0, grade: 0, samples: 0, defect_broken: 0, defect_grade: 0 };
    var modelGroups = Object.create(null);
    var recordTargets = Object.create(null);
    var seenBatchIds = Object.create(null);
    var blockingErrors = [];
    var missingKafaaModels = [];
    var blockingDetails = [];

    for (var j = 0; j < enriched.length; j++) {
      var rec = enriched[j];
      if (rec.id) {
        if (seenBatchIds[rec.id]) continue;
        seenBatchIds[rec.id] = true;
      }
      var recUnified = computeRecordUnifiedTotal(rec);
      var targetRes = resolveTargetPackingForRecord(rec, reg);
      if (rec.id) recordTargets[rec.id] = targetRes;

      if (targetRes && targetRes.ok === false && targetRes.blockingError) {
        if (blockingErrors.indexOf(targetRes.blockingError) === -1) {
          blockingErrors.push(targetRes.blockingError);
        }
        if (targetRes.missingModelNumber && missingKafaaModels.indexOf(targetRes.missingModelNumber) === -1) {
          missingKafaaModels.push(targetRes.missingModelNumber);
        }
        blockingDetails.push({
          id: rec.id,
          shortCode: extractRecordModelNumber(rec) || rec.shortCode || '',
          categoryLabel: rec.categoryLabel,
          pieces: rec.totalPieces,
          reason: targetRes.blockingError
        });
      }

      qtySum += rec.qty;
      totalPieces += rec.totalPieces;
      totalUnified += recUnified;
      if (byCategory[rec.categoryKey] != null) byCategory[rec.categoryKey] += rec.totalPieces;

      var groupKeySc = extractRecordModelNumber(rec) || rec.shortCode || '—';
      if (!modelGroups[groupKeySc]) {
        modelGroups[groupKeySc] = {
          shortCode: groupKeySc,
          modelName: rec.baseModelTitle || rec.itemNameNormalized,
          recordsCount: 0,
          pieces: 0,
          totalUnified: 0,
          eligiblePieces: 0,
          excludedPieces: 0,
          hasBlockingError: false,
          destinationNote: '',
          _destNotesSet: []
        };
      }
      var mg = modelGroups[groupKeySc];
      mg.recordsCount += 1;
      mg.pieces += rec.totalPieces;
      mg.totalUnified += recUnified;
      if (rec.includedInPacking) mg.eligiblePieces += rec.totalPieces;
      else mg.excludedPieces += rec.totalPieces;
      if (targetRes && targetRes.ok === false) mg.hasBlockingError = true;
      if (targetRes && targetRes.note && mg._destNotesSet.indexOf(targetRes.note) === -1) {
        mg._destNotesSet.push(targetRes.note);
      }
    }

    var destinations = Object.keys(modelGroups).map(function (sc) {
      var mg = modelGroups[sc];
      mg.destinationNote = mg._destNotesSet.join(' | ');
      delete mg._destNotesSet;
      return mg;
    });

    var remainingPendingCount = Math.max(0, rawPending.length - enriched.length);
    var isPartial = enriched.length > 0 && remainingPendingCount > 0;
    var hasBlockingErrors = blockingErrors.length > 0;

    return {
      canConfirm: enriched.length > 0 && !hasBlockingErrors,
      hasRecords: enriched.length > 0,
      hasBlockingErrors: hasBlockingErrors,
      blockingErrors: blockingErrors,
      missingKafaaModels: missingKafaaModels,
      blockingDetails: blockingDetails,
      isPartial: isPartial,
      totalPendingCount: rawPending.length,
      remainingPendingCount: remainingPendingCount,
      recordsCount: enriched.length,
      alreadyPostedSkippedCount: alreadyPostedSkippedCount,
      qtySum: qtySum,
      totalPieces: totalPieces,
      totalUnified: totalUnified,
      byCategory: byCategory,
      destinations: destinations,
      recordTargets: recordTargets,
      enrichedRecords: enriched,
      recordIds: enriched.map(function (r) { return r.id; })
    };
  }

  function computeAutoBucketsVerificationTotals(autoBuckets, templateType, ratio) {
    var bMap = autoBuckets || {};
    var keys = Object.keys(bMap);
    var rawPieces = 0;
    var kafaaPieces = 0;
    var brokenTranjUnits = 0;
    var rNum = Number(ratio) || 0;
    for (var i = 0; i < keys.length; i++) {
      var b = bMap[keys[i]];
      if (!b) continue;
      var theriRaw = (Number(b.theriPacks) || 0) * rNum;
      if (templateType === 'tranj') {
        var bTr = Number(b.brokenTranj) || 0;
        var bP = Number(b.brokenPants) || 0;
        var bS = Number(b.brokenShirt) || 0;
        var kP = Number(b.kafaaPants) || 0;
        var kS = Number(b.kafaaShirt) || 0;
        var gP = Number(b.gradePants) || 0;
        var gS = Number(b.gradeShirt) || 0;
        rawPieces += theriRaw + bTr + bP + bS + kP + kS + gP + gS;
        kafaaPieces += kP + kS;
        brokenTranjUnits += bTr;
      } else {
        var b1 = Number(b.brokenSingle) || 0;
        var k1 = Number(b.kafaaSingle) || 0;
        var g1 = Number(b.gradeSingle) || 0;
        rawPieces += theriRaw + b1 + k1 + g1;
        kafaaPieces += k1;
      }
    }
    return {
      rawPieces: rawPieces,
      kafaaPieces: kafaaPieces,
      brokenTranjUnits: brokenTranjUnits
    };
  }

  var _stageSeq = 0;

  /**
   * إضافة سحبات يومية جديدة إلى قائمة انتظار الترحيل مع ضمان فرادة المعرّفات
   * وعدم المساس بأي سجلات مرحّلة سابقة في الأرشيف الدائم.
   */
  function stageDailyPullRecords(existingPulls, newRecords) {
    var existing = Array.isArray(existingPulls) ? existingPulls : [];
    var usedIds = Object.create(null);
    for (var i = 0; i < existing.length; i++) {
      if (existing[i] && existing[i].id) usedIds[existing[i].id] = true;
    }
    var staged = (newRecords || []).map(function (r, idx) {
      var candidate = r && r.id ? String(r.id) : '';
      if (!candidate || usedIds[candidate]) {
        _stageSeq += 1;
        candidate = ((r && r.source) || 'imp') + '-' + Date.now() + '-' + _stageSeq + '-' + idx;
        while (usedIds[candidate]) {
          _stageSeq += 1;
          candidate = ((r && r.source) || 'imp') + '-' + Date.now() + '-' + _stageSeq;
        }
      }
      usedIds[candidate] = true;
      return Object.assign({}, r, {
        id: candidate,
        postingStatus: 'pending',
        postingBatchId: null,
        postedAt: null
      });
    });
    return {
      staged: staged,
      pulls: existing.concat(staged)
    };
  }

  function confirmPostingBatch(workspaceOrState, userCtx, timestampIso, selectedRecordIds) {
    var ws = workspaceOrState || {};
    var review = previewPostingBatch(ws, selectedRecordIds);
    if (review.hasBlockingErrors) {
      return {
        ok: false,
        error: review.blockingErrors.join(' — '),
        blockingErrors: review.blockingErrors.slice(),
        missingKafaaModels: review.missingKafaaModels.slice(),
        blockingDetails: review.blockingDetails.slice(),
        verification: {
          ok: false,
          failedRecords: review.blockingDetails.slice(),
          verifiedCards: []
        }
      };
    }
    if (!review.canConfirm) {
      return {
        ok: false,
        error: review.alreadyPostedSkippedCount > 0
          ? 'لا يُسمح بترحيل نفس السجلات مرتين بالخطأ.'
          : 'لا توجد سجلات يومية بانتظار الترحيل.'
      };
    }

    var nowIso = timestampIso || new Date().toISOString();
    var user = (userCtx && userCtx.name && cleanSpaces(userCtx.name)) || 'مستخدم محلي';
    var role = (userCtx && userCtx.role) || 'data_entry';
    var prevBatches = Array.isArray(ws.postingBatches) ? ws.postingBatches.slice() : [];
    var maxBatchNum = 0;
    for (var mb = 0; mb < prevBatches.length; mb++) {
      var bn = Number(prevBatches[mb] && prevBatches[mb].batchNumber) || 0;
      if (bn > maxBatchNum) maxBatchNum = bn;
    }
    var batchNumber = maxBatchNum + 1;
    var batchId = 'batch-' + Date.now() + '-' + batchNumber;
    var postedDay = toLocalDateKey(nowIso);

    var idSet = Object.create(null);
    for (var i = 0; i < review.recordIds.length; i++) idSet[review.recordIds[i]] = true;

    var activePostedIds = Object.create(null);
    for (var bi = 0; bi < prevBatches.length; bi++) {
      if (prevBatches[bi].status === 'posted') {
        var bIds = prevBatches[bi].recordIds || [];
        for (var ri = 0; ri < bIds.length; ri++) activePostedIds[bIds[ri]] = prevBatches[bi].batchId;
      }
    }

    var reg = {
      shortageModels: ws.shortageModels || [],
      completedModels: ws.completedModels || [],
      packingCards: ws.packingCards || []
    };

    // 1) قياس حالة بطاقات الباكينج المستهدفة (المفتوحة والمغلقة) قبل الترحيل للتحقق الفعلي بعد التحديث
    var openCardsById = Object.create(null);
    var closedKafaaCardsById = Object.create(null);
    var linkedKafaaAddsByCardId = Object.create(null);
    var recTargets = review.recordTargets || {};
    var enrichedBatch = review.enrichedRecords || [];
    var batchKafaaIdSet = Object.create(null);

    for (var ei = 0; ei < enrichedBatch.length; ei++) {
      var eRec = enrichedBatch[ei];
      var tInfo = eRec && eRec.id ? recTargets[eRec.id] : null;
      if (eRec && eRec.categoryKey === 'kafaa' && eRec.id) {
        batchKafaaIdSet[eRec.id] = true;
      }
      var boundForCardLink = (tInfo && tInfo.openTargetCards && tInfo.openTargetCards.length > 0)
        ? tInfo.openTargetCards
        : ((tInfo && tInfo.closedTargetCards && tInfo.closedTargetCards.length > 0) ? tInfo.closedTargetCards : []);

      if (tInfo && tInfo.openTargetCards && tInfo.openTargetCards.length > 0) {
        for (var oc = 0; oc < tInfo.openTargetCards.length; oc++) {
          var oCard = tInfo.openTargetCards[oc];
          if (oCard && oCard.cardId) openCardsById[oCard.cardId] = oCard;
        }
      } else if (eRec && eRec.categoryKey === 'kafaa' && tInfo && tInfo.closedTargetCards && tInfo.closedTargetCards.length > 0) {
        for (var cc = 0; cc < tInfo.closedTargetCards.length; cc++) {
          var cCard = tInfo.closedTargetCards[cc];
          if (cCard && cCard.cardId) closedKafaaCardsById[cCard.cardId] = cCard;
        }
      }

      if (eRec && eRec.categoryKey === 'kafaa' && eRec.id && boundForCardLink.length > 0) {
        for (var lci = 0; lci < boundForCardLink.length; lci++) {
          var lcId = boundForCardLink[lci] && boundForCardLink[lci].cardId;
          if (!lcId) continue;
          if (!linkedKafaaAddsByCardId[lcId]) linkedKafaaAddsByCardId[lcId] = [];
          if (linkedKafaaAddsByCardId[lcId].indexOf(eRec.id) === -1) {
            linkedKafaaAddsByCardId[lcId].push(eRec.id);
          }
        }
      }
    }

    var openCardIdsList = Object.keys(openCardsById);
    var closedKafaaCardIdsList = Object.keys(closedKafaaCardsById);
    var beforePostedEnriched = (openCardIdsList.length > 0 || closedKafaaCardIdsList.length > 0)
      ? enrichPullRecords(getPostedPulls(ws.pulls || []))
      : [];
    var beforeStates = Object.create(null);
    for (var bci = 0; bci < openCardIdsList.length; bci++) {
      var bcId = openCardIdsList[bci];
      var bCard = openCardsById[bcId];
      var bSt = computePackingCardState(bCard, beforePostedEnriched, reg);
      beforeStates[bcId] = {
        state: bSt,
        autoTotals: computeAutoBucketsVerificationTotals(bSt.autoBucketsSnapshot, bCard.templateType, bSt.ratio),
        overflowPieces: (bSt.unallocatedOverflow && Number(bSt.unallocatedOverflow.totalPieces)) || 0
      };
    }

    // 2) تجهيز السجلات المُرحّلة وربطها المباشر برقم الموديل وببطاقة/بطاقات الباكينج المستهدفة في كلا الجانبين
    var nextPulls = (ws.pulls || []).map(function (r) {
      if (idSet[r.id]) {
        var rTarget = recTargets[r.id];
        var targetBoundCards = (rTarget && rTarget.openTargetCards && rTarget.openTargetCards.length > 0)
          ? rTarget.openTargetCards
          : ((rTarget && rTarget.closedTargetCards && rTarget.closedTargetCards.length > 0) ? rTarget.closedTargetCards : []);
        var targetBoundIds = targetBoundCards.map(function (c) { return c.cardId; });
        var targetModelNo = (rTarget && rTarget.modelNumber) || extractRecordModelNumber(r);
        return Object.assign({}, r, {
          postingStatus: 'posted',
          postingBatchId: batchId,
          postedAt: nowIso,
          postedTargetCardIds: targetBoundIds,
          postedTargetModelNumber: targetModelNo
        });
      }
      if (r.postingStatus === 'pending' && activePostedIds[r.id]) {
        return Object.assign({}, r, {
          postingStatus: 'posted',
          postingBatchId: r.postingBatchId || activePostedIds[r.id]
        });
      }
      return r;
    });

    // حفظ ربط سجلات الكفاءة مباشرة داخل بيانات بطاقات الباكينج المستهدفة (linkedKafaaRecordIds)
    var nextPackingCards = (Array.isArray(ws.packingCards) ? ws.packingCards : []).map(function (c) {
      if (!c || !linkedKafaaAddsByCardId[c.cardId]) return c;
      var existingLinked = Array.isArray(c.linkedKafaaRecordIds) ? c.linkedKafaaRecordIds.slice() : [];
      var toAdd = linkedKafaaAddsByCardId[c.cardId];
      for (var ai = 0; ai < toAdd.length; ai++) {
        if (existingLinked.indexOf(toAdd[ai]) === -1) existingLinked.push(toAdd[ai]);
      }
      return Object.assign({}, c, { linkedKafaaRecordIds: existingLinked });
    });
    var nextCardsById = Object.create(null);
    for (var nci = 0; nci < nextPackingCards.length; nci++) {
      if (nextPackingCards[nci] && nextPackingCards[nci].cardId) {
        nextCardsById[nextPackingCards[nci].cardId] = nextPackingCards[nci];
      }
    }
    var afterReg = {
      shortageModels: reg.shortageModels,
      completedModels: reg.completedModels,
      packingCards: nextPackingCards
    };

    // 3) التحقق الإلزامي بعد الترحيل: لا يُسجّل نجاح الترحيل إلا بعد التأكد فعليًا من وصول القطع إلى الباكينج المطابق لرقم الموديل وعدم تسربها لأي موديل آخر
    var afterStates = Object.create(null);
    var verifiedCards = [];
    var failedRecords = [];

    if (openCardIdsList.length > 0 || closedKafaaCardIdsList.length > 0) {
      var afterPostedEnriched = enrichPullRecords(getPostedPulls(nextPulls));

      for (var aci = 0; aci < openCardIdsList.length; aci++) {
        var acId = openCardIdsList[aci];
        var aCard = nextCardsById[acId] || openCardsById[acId];
        var aSt = computePackingCardState(aCard, afterPostedEnriched, afterReg);
        afterStates[acId] = {
          state: aSt,
          autoTotals: computeAutoBucketsVerificationTotals(aSt.autoBucketsSnapshot, aCard.templateType, aSt.ratio),
          overflowPieces: (aSt.unallocatedOverflow && Number(aSt.unallocatedOverflow.totalPieces)) || 0
        };
      }

      // فحص عدم تسرّب أي قطعة كفاءة من هذه الدفعة إلى أي باكينج يخص موديلًا آخر
      var hasBatchKafaa = Object.keys(batchKafaaIdSet).length > 0;
      if (hasBatchKafaa) {
        for (var oci = 0; oci < nextPackingCards.length; oci++) {
          var chkCard = nextPackingCards[oci];
          if (!chkCard) continue;
          var chkModelNo = getCardModelNumber(chkCard);
          var chkPart = partitionPullRecordsForCard(chkCard, afterPostedEnriched, afterReg);
          for (var cmi = 0; cmi < chkPart.allMatching.length; cmi++) {
            var matchedRec = chkPart.allMatching[cmi];
            if (matchedRec && batchKafaaIdSet[matchedRec.id] && extractRecordModelNumber(matchedRec) !== chkModelNo) {
              failedRecords.push({
                id: matchedRec.id,
                shortCode: extractRecordModelNumber(matchedRec),
                categoryLabel: matchedRec.categoryLabel,
                pieces: matchedRec.totalPieces,
                reason: 'تسرّب غير مسموح لقطعة كفاءة الموديل ' + extractRecordModelNumber(matchedRec) + ' داخل باكينج الموديل ' + chkModelNo
              });
            }
          }
        }
      }

      // فحص وصول كل سجل كفاءة موجه إلى باكينج مغلق داخل قائمة المعلقات الفعلية للبطاقة المطابقة
      for (var cki = 0; cki < enrichedBatch.length; cki++) {
        var ckRec = enrichedBatch[cki];
        if (!ckRec || ckRec.categoryKey !== 'kafaa') continue;
        var ckTarget = ckRec.id ? recTargets[ckRec.id] : null;
        if (!ckTarget || (ckTarget.openTargetCards && ckTarget.openTargetCards.length > 0)) continue;
        var closedTargets = (ckTarget.closedTargetCards || []);
        if (closedTargets.length === 0) {
          failedRecords.push({
            id: ckRec.id,
            shortCode: extractRecordModelNumber(ckRec),
            categoryLabel: ckRec.categoryLabel,
            pieces: ckRec.totalPieces,
            reason: 'لا يوجد باكينج للموديل رقم ' + extractRecordModelNumber(ckRec)
          });
          continue;
        }
        var enteredClosed = false;
        for (var cti = 0; cti < closedTargets.length; cti++) {
          var tcCard = nextCardsById[closedTargets[cti].cardId] || closedTargets[cti];
          if (getCardModelNumber(tcCard) !== extractRecordModelNumber(ckRec)) continue;
          var tcPart = partitionPullRecordsForCard(tcCard, afterPostedEnriched, afterReg);
          var inBlocked = tcPart.blockedWhileClosedRecords.some(function (br) { return br && br.id === ckRec.id; });
          var inLinked = Array.isArray(tcCard.linkedKafaaRecordIds) && tcCard.linkedKafaaRecordIds.indexOf(ckRec.id) !== -1;
          if (inBlocked && inLinked) {
            enteredClosed = true;
            verifiedCards.push({
              cardId: tcCard.cardId,
              shortCode: getCardModelNumber(tcCard),
              templateType: tcCard.templateType,
              templateLabel: getTemplateLabel(tcCard.templateType),
              status: 'closed',
              addedRawPieces: 0,
              addedKafaaPieces: 0,
              pendingWhileClosedAdded: ckRec.totalPieces
            });
            break;
          }
        }
        if (!enteredClosed) {
          failedRecords.push({
            id: ckRec.id,
            shortCode: extractRecordModelNumber(ckRec),
            categoryLabel: ckRec.categoryLabel,
            pieces: ckRec.totalPieces,
            reason: 'تعذر ربط قطعة الكفاءة داخل بيانات الباكينج المغلق للموديل رقم ' + extractRecordModelNumber(ckRec)
          });
        }
      }

      // تجميع الكميات المتوقعة لكل مجموعة بطاقات مفتوحة مستهدفة + فحص دخول كل سجل بعينه ومطابقة رقم الموديل
      var expectedByGroup = Object.create(null);
      for (var vi = 0; vi < enrichedBatch.length; vi++) {
        var vRec = enrichedBatch[vi];
        var vTarget = vRec && vRec.id ? recTargets[vRec.id] : null;
        if (!vTarget || !vTarget.openTargetCards || vTarget.openTargetCards.length === 0) continue;

        var openIds = vTarget.openTargetCards.map(function (c) { return c.cardId; });
        var enteredCard = false;
        var vModelNo = extractRecordModelNumber(vRec);
        for (var oi = 0; oi < openIds.length; oi++) {
          var tCardCheck = nextCardsById[openIds[oi]] || openCardsById[openIds[oi]];
          if (vRec.categoryKey === 'kafaa' && getCardModelNumber(tCardCheck) !== vModelNo) {
            continue;
          }
          var stAfter = afterStates[openIds[oi]].state;
          var inUsed = (stAfter.liveUncommittedRecordIds || []).indexOf(vRec.id) !== -1;
          var inOverflow = (stAfter.unallocatedOverflow && Array.isArray(stAfter.unallocatedOverflow.items))
            ? stAfter.unallocatedOverflow.items.some(function (it) { return it && it.recordId === vRec.id; })
            : false;
          if (inUsed || inOverflow) {
            enteredCard = true;
            break;
          }
        }
        if (!enteredCard) {
          failedRecords.push({
            id: vRec.id,
            shortCode: vModelNo,
            categoryLabel: vRec.categoryLabel,
            pieces: vRec.totalPieces,
            reason: 'لم يظهر السجل داخل بيانات باكينج الموديل رقم ' + vModelNo + ' بعد الترحيل'
          });
          continue;
        }

        var grpKey = openIds.slice().sort().join('|');
        if (!expectedByGroup[grpKey]) {
          expectedByGroup[grpKey] = {
            openIds: openIds,
            templateType: vTarget.openTargetCards[0].templateType,
            shortCode: vModelNo,
            expectedRawPieces: 0,
            expectedKafaaPieces: 0,
            expectedKafaaFullTranjUnits: 0
          };
        }
        var grp = expectedByGroup[grpKey];
        if (vRec.categoryKey === 'theri') {
          var refRatio = Number(afterStates[openIds[0]].state.ratio) || Number(vRec.piecesPerTheri) || 0;
          grp.expectedRawPieces += (Number(vRec.qty) || 0) * refRatio;
        } else {
          grp.expectedRawPieces += (Number(vRec.totalPieces) || 0);
          if (vRec.categoryKey === 'kafaa') {
            if (grp.templateType === 'tranj' && vRec.pieceRole === 'tranj_full') {
              grp.expectedKafaaFullTranjUnits += (Number(vRec.totalPieces) || 0);
            } else {
              grp.expectedKafaaPieces += (Number(vRec.totalPieces) || 0);
            }
          }
        }
      }

      var grpKeys = Object.keys(expectedByGroup);
      for (var gi = 0; gi < grpKeys.length; gi++) {
        var g = expectedByGroup[grpKeys[gi]];
        var rawDelta = 0;
        var kafaaDelta = 0;
        var brokenTranjDelta = 0;
        var overflowDelta = 0;
        for (var ci = 0; ci < g.openIds.length; ci++) {
          var cid = g.openIds[ci];
          var bf = beforeStates[cid];
          var af = afterStates[cid];
          rawDelta += (af.autoTotals.rawPieces - bf.autoTotals.rawPieces);
          kafaaDelta += (af.autoTotals.kafaaPieces - bf.autoTotals.kafaaPieces);
          brokenTranjDelta += (af.autoTotals.brokenTranjUnits - bf.autoTotals.brokenTranjUnits);
          overflowDelta += Math.max(0, af.overflowPieces - bf.overflowPieces);
        }

        var rawCovered = rawDelta + overflowDelta;
        var kafaaCovered = kafaaDelta + overflowDelta;
        var brokenCovered = brokenTranjDelta + overflowDelta;

        if (rawCovered + 1e-6 < g.expectedRawPieces) {
          failedRecords.push({
            shortCode: g.shortCode,
            categoryLabel: 'إجمالي الباكينج',
            pieces: g.expectedRawPieces,
            reason: 'الكمية المضافة فعليًا للباكينج (' + rawCovered + ') أقل من المتوقع (' + g.expectedRawPieces + ')'
          });
        } else if (g.expectedKafaaPieces > 0 && kafaaCovered + 1e-6 < g.expectedKafaaPieces) {
          failedRecords.push({
            shortCode: g.shortCode,
            categoryLabel: 'كفاءة',
            pieces: g.expectedKafaaPieces,
            reason: 'قطع الكفاءة المضافة فعليًا للباكينج (' + kafaaCovered + ') أقل من المتوقع (' + g.expectedKafaaPieces + ')'
          });
        } else if (g.expectedKafaaFullTranjUnits > 0 && brokenCovered + 1e-6 < g.expectedKafaaFullTranjUnits) {
          failedRecords.push({
            shortCode: g.shortCode,
            categoryLabel: 'كفاءة (ترنج كامل)',
            pieces: g.expectedKafaaFullTranjUnits,
            reason: 'وحدات الترنج الكامل المصنف كفاءة المضافة فعليًا (' + brokenCovered + ') أقل من المتوقع (' + g.expectedKafaaFullTranjUnits + ')'
          });
        } else {
          for (var vc = 0; vc < g.openIds.length; vc++) {
            var vCid = g.openIds[vc];
            var vCard = nextCardsById[vCid] || openCardsById[vCid];
            var vRawD = afterStates[vCid].autoTotals.rawPieces - beforeStates[vCid].autoTotals.rawPieces;
            verifiedCards.push({
              cardId: vCid,
              shortCode: getCardModelNumber(vCard),
              templateType: vCard.templateType,
              templateLabel: getTemplateLabel(vCard.templateType),
              status: 'open',
              addedRawPieces: vRawD,
              addedKafaaPieces: afterStates[vCid].autoTotals.kafaaPieces - beforeStates[vCid].autoTotals.kafaaPieces,
              afterTotalPieces: afterStates[vCid].state.totals.actualTotalPieces
            });
          }
        }
      }

      if (failedRecords.length > 0) {
        return {
          ok: false,
          error: 'فشل التحقق من وصول البيانات فعليًا إلى الباكينج المستهدف؛ لم يُسجّل نجاح الترحيل: ' +
            failedRecords.map(function (f) { return 'موديل ' + f.shortCode + ' (' + f.categoryLabel + '): ' + f.reason; }).join(' — '),
          verification: {
            ok: false,
            failedRecords: failedRecords,
            verifiedCards: []
          }
        };
      }
    }

    var batch = {
      batchId: batchId,
      batchNumber: batchNumber,
      postedAt: nowIso,
      postedDay: postedDay,
      postedBy: user,
      postedByUuid: (userCtx && userCtx.id) ? String(userCtx.id) : null,
      role: role,
      isPartial: review.isPartial,
      remainingPendingCount: review.remainingPendingCount,
      recordIds: review.recordIds.slice(),
      recordsCount: review.recordsCount,
      qtySum: review.qtySum,
      piecesSum: review.totalPieces,
      totalUnifiedSum: review.totalUnified,
      byCategory: review.byCategory,
      destinationsSummary: review.destinations.map(function (d) { return d.shortCode + ' (' + d.pieces + ' ق / TOTAL: ' + d.totalUnified + ')'; }).join('، '),
      verifiedCards: verifiedCards,
      status: 'posted',
      rolledBackAt: null,
      rolledBackBy: null
    };

    prevBatches.push(batch);
    var prevLog = Array.isArray(ws.postingAuditLog) ? ws.postingAuditLog.slice() : [];
    var logDetails = batch.destinationsSummary + (review.isPartial ? (' — ترحيل جزئي (تبقّى ' + review.remainingPendingCount + ' سجل في السحب اليومي)') : '');
    prevLog.push({
      id: 'plog-' + Date.now() + '-' + batchNumber,
      action: 'post',
      actionLabel: 'ترحيل الشغل',
      batchId: batchId,
      batchNumber: batchNumber,
      at: nowIso,
      day: postedDay,
      userName: user,
      role: role,
      isPartial: review.isPartial,
      recordsCount: review.recordsCount,
      piecesSum: review.totalPieces,
      totalUnifiedSum: review.totalUnified,
      details: logDetails
    });

    return {
      ok: true,
      batch: batch,
      isPartial: review.isPartial,
      remainingPendingCount: review.remainingPendingCount,
      pulls: nextPulls,
      packingCards: nextPackingCards,
      postingBatches: prevBatches,
      postingAuditLog: prevLog,
      verification: {
        ok: true,
        verifiedCards: verifiedCards,
        failedRecords: []
      }
    };
  }

  function canRollbackLastBatch(workspaceOrState, currentTimestampIso, userCtx) {
    var ws = workspaceOrState || {};
    var batches = Array.isArray(ws.postingBatches) ? ws.postingBatches : [];
    var todayKey = toLocalDateKey(currentTimestampIso || new Date().toISOString());

    if (batches.length === 0) {
      return {
        allowed: false,
        reason: 'غير متاح: لا توجد أي عملية ترحيل منفذة لليوم الحالي حتى الآن.'
      };
    }

    var lastBatch = batches[batches.length - 1];
    if (lastBatch.status === 'rolled_back') {
      return {
        allowed: false,
        reason: 'غير متاح: تم التراجع بالفعل عن آخر عملية ترحيل (#' + lastBatch.batchNumber + ')، ولا يُسمح بالتراجع عن عملية أقدم أو أكثر من آخر عملية.'
      };
    }

    var deniedByOwnership = false;
    var ownershipReason = '';
    if (userCtx) {
      var isAdmin = !!(userCtx.isAdmin || userCtx.role === 'admin' || userCtx.role === 'a');
      var uName = userCtx.name || userCtx.u || '';
      var uId = userCtx.id ? String(userCtx.id) : '';
      if (!isAdmin) {
        var isCreator = false;
        var hasUuidOwnership = !!(uId && lastBatch.postedByUuid);
        if (hasUuidOwnership) {
          isCreator = (uId === String(lastBatch.postedByUuid));
        } else if (uName && lastBatch.postedBy) {
          isCreator = (cleanSpaces(uName) === cleanSpaces(lastBatch.postedBy));
        }
        if (!isCreator && (lastBatch.postedByUuid || lastBatch.postedBy)) {
          deniedByOwnership = true;
          ownershipReason = 'غير متاح: الدفعة (#' + lastBatch.batchNumber + ') أنشأها المستخدم (' + (lastBatch.postedBy || lastBatch.postedByUuid) + '). التراجع متاح لمنشئ الدفعة نفسه أو للمدير العام فقط.';
        }
      }
    }

    if (deniedByOwnership) {
      return {
        allowed: false,
        deniedByOwnership: true,
        reason: ownershipReason
      };
    }

    if (lastBatch.postedDay !== todayKey) {
      return {
        allowed: false,
        reason: 'غير متاح: آخر عملية ترحيل كانت بتاريخ (' + lastBatch.postedDay + ')، والتراجع مسموح فقط لآخر عملية ترحيل تمت في اليوم الحالي بتوقيت مصر (' + todayKey + ').'
      };
    }

    return {
      allowed: true,
      batch: lastBatch,
      reason: 'جاهز للتراجع عن آخر عملية ترحيل اليوم (#' + lastBatch.batchNumber + ': ' + lastBatch.recordsCount + ' سجل / ' + lastBatch.piecesSum + ' قطعة).'
    };
  }

  function subtractRecordFromCommittedBuckets(card, enrichedRec) {
    var nextCard = Object.assign({}, card);
    if (!nextCard.committedBuckets) return nextCard;
    var ratio = Number(toWesternDigits(nextCard.ratio)) || 0;
    var acc = accumulateRecordsIntoBuckets({}, [enrichedRec], nextCard.templateType, ratio);
    var buckets = cloneBuckets(nextCard.committedBuckets);
    var deltaClrs = Object.keys(acc.buckets);

    for (var i = 0; i < deltaClrs.length; i++) {
      var clr = deltaClrs[i];
      if (!buckets[clr]) continue;
      var db = acc.buckets[clr];
      for (var fi = 0; fi < BUCKET_NUM_FIELDS.length; fi++) {
        var f = BUCKET_NUM_FIELDS[fi];
        buckets[clr][f] = Math.max(0, (Number(buckets[clr][f]) || 0) - (Number(db[f]) || 0));
      }
      if (!hasAnyNonZeroField(buckets[clr]) && !(nextCard.colorTargets && nextCard.colorTargets[clr] > 0)) {
        delete buckets[clr];
      }
    }

    var excl = nextCard.committedExcluded || { samplesPieces: 0, defectBrokenPieces: 0, defectGradePieces: 0, recordsCount: 0 };
    nextCard.committedBuckets = buckets;
    nextCard.committedExcluded = {
      samplesPieces: Math.max(0, excl.samplesPieces - acc.excluded.samplesPieces),
      defectBrokenPieces: Math.max(0, excl.defectBrokenPieces - acc.excluded.defectBrokenPieces),
      defectGradePieces: Math.max(0, excl.defectGradePieces - acc.excluded.defectGradePieces),
      recordsCount: Math.max(0, excl.recordsCount - acc.excluded.recordsCount)
    };
    return nextCard;
  }

  function rollbackLastPostingBatch(workspaceOrState, userCtx, timestampIso) {
    var ws = workspaceOrState || {};
    var nowIso = timestampIso || new Date().toISOString();
    var check = canRollbackLastBatch(ws, nowIso, userCtx);
    if (!check.allowed) {
      return { ok: false, error: check.reason };
    }

    var targetBatch = check.batch;
    var user = (userCtx && userCtx.name && cleanSpaces(userCtx.name)) || 'مستخدم محلي';
    var role = (userCtx && userCtx.role) || 'data_entry';
    var rollbackIdSet = Object.create(null);
    var rids = targetBatch.recordIds || [];
    for (var i = 0; i < rids.length; i++) rollbackIdSet[rids[i]] = true;

    // السجلات التي حذفها المستخدم نهائياً من «إنتاج التشغيل» لا تعود إلى قائمة السحب عند إلغاء الترحيل
    var deletedIdSet = Object.create(null);
    var delIdsList = Array.isArray(ws.opsDeletedRecordIds) ? ws.opsDeletedRecordIds : [];
    for (var di = 0; di < delIdsList.length; di++) deletedIdSet[delIdsList[di]] = true;

    // إعادة السجلات إلى قائمة سحب السيستم اليومية مع الحفاظ على جميع السجلات دون حذف
    var rolledBackEnriched = [];
    var nextPulls = (ws.pulls || []).filter(function (r) {
      return !(r && deletedIdSet[r.id]);
    }).map(function (r) {
      if (!rollbackIdSet[r.id]) return r;
      rolledBackEnriched.push(enrichPullRecord(r));
      return Object.assign({}, r, {
        postingStatus: 'pending',
        postingBatchId: null,
        postedAt: null,
        postedTargetCardIds: null,
        postedTargetModelNumber: null,
        lastRolledBackAt: nowIso
      });
    });

    // عكس أثر السجلات التي تجمّدت في بطاقات أُغلقت بعد الترحيل، دون المساس بأي تعديلات يدوية (manualEdits)
    var nextCards = (ws.packingCards || []).map(function (card) {
      var consumed = card.consumedRecordIds || [];
      var pending = card.closedPendingIds || [];
      var ignored = card.ignoredClosedRecordIds || [];
      var linkedK = card.linkedKafaaRecordIds || [];

      var updated = Object.assign({}, card, {
        consumedRecordIds: consumed.filter(function (id) { return !rollbackIdSet[id]; }),
        closedPendingIds: pending.filter(function (id) { return !rollbackIdSet[id]; }),
        ignoredClosedRecordIds: ignored.filter(function (id) { return !rollbackIdSet[id]; }),
        linkedKafaaRecordIds: linkedK.filter(function (id) { return !rollbackIdSet[id]; })
      });

      for (var j = 0; j < rolledBackEnriched.length; j++) {
        var er = rolledBackEnriched[j];
        if (consumed.indexOf(er.id) !== -1) {
          updated = subtractRecordFromCommittedBuckets(updated, er);
        }
      }
      // ضمان عدم المساس بـ manualEdits وcolorTargets وتفاصيل البطاقة
      return updated;
    });

    var nextBatches = (ws.postingBatches || []).map(function (b) {
      if (b.batchId !== targetBatch.batchId) return b;
      return Object.assign({}, b, {
        status: 'rolled_back',
        rolledBackAt: nowIso,
        rolledBackBy: user
      });
    });

    var nextOpsDeleted = (Array.isArray(ws.opsDeletedRecordIds) ? ws.opsDeletedRecordIds : []).filter(function (id) {
      return !rollbackIdSet[id];
    });

    var prevLog = Array.isArray(ws.postingAuditLog) ? ws.postingAuditLog.slice() : [];
    prevLog.push({
      id: 'plog-' + Date.now() + '-rb-' + targetBatch.batchNumber,
      action: 'rollback',
      actionLabel: 'إلغاء آخر ترحيل',
      batchId: targetBatch.batchId,
      batchNumber: targetBatch.batchNumber,
      at: nowIso,
      day: toLocalDateKey(nowIso),
      userName: user,
      role: role,
      recordsCount: targetBatch.recordsCount,
      piecesSum: targetBatch.piecesSum,
      totalUnifiedSum: targetBatch.totalUnifiedSum != null ? targetBatch.totalUnifiedSum : targetBatch.piecesSum,
      details: 'إرجاع ' + targetBatch.recordsCount + ' سجلًا إلى قائمة سحب السيستم اليومية بحالتها الأصلية دون مساس بالتعديلات اليدوية'
    });

    return {
      ok: true,
      rolledBackBatch: nextBatches[nextBatches.length - 1],
      pulls: nextPulls,
      packingCards: nextCards,
      opsDeletedRecordIds: nextOpsDeleted,
      postingBatches: nextBatches,
      postingAuditLog: prevLog
    };
  }

  /**
   * محاذاة وتحليل معادلات قالب باكينج ترنج الأصلي #256 للمقارنة بين المعادلة الأصلية والمصححة.
   */
  function evaluateOriginalTranj256Comparison(template256) {
    var rows = template256.colors || [];
    var tgtUnits = 0, theriPcs = 0, brokenTranjPcs = 0, brokenP = 0, brokenS = 0, kafaa = 0, grade = 0;
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      tgtUnits += r.targetQty;
      theriPcs += r.theriPieces;
      brokenTranjPcs += (r.brokenTranj * 2);
      brokenP += r.brokenPants;
      brokenS += r.brokenShirt;
      kafaa += (r.kafaaPants + r.kafaaShirt);
      grade += (r.gradePants + r.gradeShirt);
    }
    var tgtPcs = tgtUnits * 2;
    var trueBrokenPcs = brokenTranjPcs + brokenP + brokenS;
    var actualPcs = theriPcs + trueBrokenPcs + kafaa + grade;
    var buggyBrokenNumerator = brokenP + brokenS + (brokenTranjPcs * 2);

    return {
      runNumber: '256',
      targetUnits: tgtUnits,
      targetPieces: tgtPcs,
      actualPieces: actualPcs,
      shortagePieces: actualPcs - tgtPcs,
      originalBuggyBrokenPctOnTarget: buggyBrokenNumerator / tgtPcs,
      correctedBrokenPctOnTarget: trueBrokenPcs / tgtPcs,
      optionB: {
        theriPct: theriPcs / actualPcs,
        brokenPct: trueBrokenPcs / actualPcs,
        kafaaPct: kafaa / actualPcs,
        gradePct: grade / actualPcs,
        modelClosingPct: actualPcs / tgtPcs
      }
    };
  }

  /**
   * تحويل مصفوفة صفوف جدولية (عناوين + بيانات) إلى سجلات سحب السيستم.
   */
  function rowsToPullRecords(headersRaw, dataRows, sourceTag) {
    var headers = (headersRaw || []).map(function (h) { return normalizeArabicText(h); });
    var findIdx = function (candidates) {
      var normCandidates = candidates.map(function (c) { return normalizeArabicText(c); });
      for (var c = 0; c < normCandidates.length; c++) {
        var i = headers.indexOf(normCandidates[c]);
        if (i !== -1) return i;
      }
      return -1;
    };

    var iNotes = findIdx(['ملاحظات']);
    var iTot = findIdx(['اجمالى القطع', 'إجمالي القطع', 'اجمالي القطع']);
    var iQty = findIdx(['الكميه', 'الكمية']);
    var iPt = findIdx(['عدد القطع بالثرى', 'عدد القطع بالثري']);
    var iSize = findIdx(['مقاس', 'المقاس']);
    var iColor = findIdx(['لون', 'اللون']);
    var iItemName = findIdx(['اسم الصنف']);
    var iItemCode = findIdx(['رقم الصنف']);
    var iShort = findIdx([
      'الرقم المختصر',
      'رقم الموديل',
      'رقم الموديل المختصر',
      'الرقم المختصر (الموديل)',
      'رقم الموديل (المختصر)',
      'كود الموديل',
      'الكود المختصر',
      'الموديل'
    ]);
    var iGroup = findIdx(['المجموعه', 'المجموعة']);
    var iDept = findIdx(['القسم']);
    var iIssued = findIdx(['صرف ل']);
    var iWh = findIdx(['من المخزن']);
    var iDocNo = findIdx(['رقم المستند']);
    var iDocDate = findIdx(['تاريخ المستند']);

    var outRecords = [];
    for (var r = 0; r < (dataRows || []).length; r++) {
      var cols = dataRows[r] || [];
      if (iPt !== -1 && normalizeArabicText(cols[iPt]) === 'الاجمالي') continue;
      if (iNotes !== -1 && normalizeArabicText(cols[iNotes]) === 'الاجمالي') continue;
      if (cols.length < 3) continue;

      var val = function (i) { return (i >= 0 && i < cols.length) ? cleanSpaces(cols[i]) : ''; };
      var shortCode = normalizeModelNumber(val(iShort));
      if (!shortCode && !val(iItemName)) continue;

      var q = safeNum(val(iQty));
      var ptRaw = cleanSpaces(toWesternDigits(val(iPt)));
      var pt = ptRaw === '' ? null : (safeNum(ptRaw) > 0 ? safeNum(ptRaw) : null);
      var totRaw = cleanSpaces(toWesternDigits(val(iTot)));
      var tot = totRaw === '' ? (pt ? q * pt : q) : safeNum(totRaw);

      outRecords.push({
        id: (sourceTag || 'imp') + '-' + Date.now() + '-' + r + '-' + Math.random().toString(36).slice(2, 6),
        excelRow: null,
        source: sourceTag || 'imported_csv',
        notesRaw: val(iNotes),
        totalPieces: tot,
        qty: q,
        piecesPerTheri: pt,
        sizeRaw: val(iSize),
        colorRaw: val(iColor),
        itemNameRaw: val(iItemName),
        itemCodeRaw: val(iItemCode),
        itemCodeFormatted: val(iItemCode),
        shortCode: shortCode,
        groupRaw: val(iGroup),
        departmentRaw: val(iDept),
        issuedToRaw: val(iIssued),
        warehouseRaw: val(iWh),
        docNo: cleanSpaces(toWesternDigits(val(iDocNo))),
        docDate: cleanSpaces(toWesternDigits(val(iDocDate)))
      });
    }
    return outRecords;
  }

  /**
   * محلل CSV/TSV محلي لاستيراد ملف سحب السيستم (يدعم الفاصلة أو Tab ويزيل BOM).
   */
  function parsePullCsvText(csvText) {
    var cleanText = String(csvText || '').replace(/^\uFEFF/, '');
    var lines = cleanText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').filter(function (l) {
      return cleanSpaces(l) !== '';
    });
    if (lines.length < 2) return [];

    var sep = (lines[0].indexOf('\t') !== -1 && lines[0].split('\t').length >= 10) ? '\t' : ',';

    function splitCsvLine(line) {
      var out = [], cur = '', inQ = false;
      for (var i = 0; i < line.length; i++) {
        var ch = line[i];
        if (ch === '"') {
          if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
          else inQ = !inQ;
        } else if (ch === sep && !inQ) {
          out.push(cur); cur = '';
        } else {
          cur += ch;
        }
      }
      out.push(cur);
      return out;
    }

    var headers = splitCsvLine(lines[0]);
    var dataRows = lines.slice(1).map(splitCsvLine);
    return rowsToPullRecords(headers, dataRows, 'imported_csv');
  }

  /**
   * قارئ ملفات XLSX داخل المتصفح دون مكتبات خارجية (يستخدم DecompressionStream لقراءة أول شيت سحب السيستم).
   */
  async function parsePullXlsxArrayBuffer(arrayBuffer) {
    var bytes = new Uint8Array(arrayBuffer);
    var dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    // البحث عن نهاية Central Directory (PK\x05\x06)
    var eocdOffset = -1;
    for (var i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) {
        eocdOffset = i;
        break;
      }
    }
    if (eocdOffset === -1) throw new Error('ملف XLSX غير صالح.');

    var cdSize = dv.getUint32(eocdOffset + 12, true);
    var cdOffset = dv.getUint32(eocdOffset + 16, true);
    var decoder = new TextDecoder('utf-8');
    var entries = {};
    var ptr = cdOffset;

    while (ptr < cdOffset + cdSize) {
      if (dv.getUint32(ptr, true) !== 0x02014b50) break;
      var compMethod = dv.getUint16(ptr + 10, true);
      var compSize = dv.getUint32(ptr + 20, true);
      var nameLen = dv.getUint16(ptr + 28, true);
      var extraLen = dv.getUint16(ptr + 30, true);
      var commentLen = dv.getUint16(ptr + 32, true);
      var localHdrOff = dv.getUint32(ptr + 42, true);
      var name = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
      ptr += 46 + nameLen + extraLen + commentLen;

      var lNameLen = dv.getUint16(localHdrOff + 26, true);
      var lExtraLen = dv.getUint16(localHdrOff + 28, true);
      var dataStart = localHdrOff + 30 + lNameLen + lExtraLen;
      var rawSlice = bytes.subarray(dataStart, dataStart + compSize);
      entries[name] = { method: compMethod, data: rawSlice };
    }

    async function readEntryText(name) {
      var ent = entries[name];
      if (!ent) return null;
      if (ent.method === 0) return decoder.decode(ent.data);
      if (ent.method === 8 && typeof DecompressionStream === 'function') {
        var ds = new DecompressionStream('deflate-raw');
        var writer = ds.writable.getWriter();
        writer.write(ent.data);
        writer.close();
        var buf = await new Response(ds.readable).arrayBuffer();
        return decoder.decode(buf);
      }
      throw new Error('صيغة ضغط XLSX غير مدعومة في هذه البيئة.');
    }

    var sharedXml = await readEntryText('xl/sharedStrings.xml');
    var sheetXml = await readEntryText('xl/worksheets/sheet1.xml');
    if (!sheetXml) {
      var sheetKey = Object.keys(entries).find(function (k) { return /^xl\/worksheets\/sheet\d+\.xml$/.test(k); });
      if (sheetKey) sheetXml = await readEntryText(sheetKey);
    }
    if (!sheetXml) return [];

    var dom = new DOMParser();
    var sharedStrings = [];
    if (sharedXml) {
      var sDoc = dom.parseFromString(sharedXml, 'application/xml');
      var sis = sDoc.getElementsByTagName('si');
      for (var si = 0; si < sis.length; si++) {
        var ts = sis[si].getElementsByTagName('t');
        var combined = '';
        for (var ti = 0; ti < ts.length; ti++) combined += (ts[ti].textContent || '');
        sharedStrings.push(combined);
      }
    }

    function colRefToIdx(ref) {
      var letters = String(ref || '').replace(/[0-9]/g, '');
      var idx = 0;
      for (var c = 0; c < letters.length; c++) {
        idx = idx * 26 + (letters.charCodeAt(c) - 64);
      }
      return Math.max(0, idx - 1);
    }

    var xDoc = dom.parseFromString(sheetXml, 'application/xml');
    var rowEls = xDoc.getElementsByTagName('row');
    var tableRows = [];
    for (var r = 0; r < rowEls.length; r++) {
      var cells = rowEls[r].getElementsByTagName('c');
      var rowArr = [];
      for (var c = 0; c < cells.length; c++) {
        var cell = cells[c];
        var colIdx = colRefToIdx(cell.getAttribute('r'));
        var tAttr = cell.getAttribute('t');
        var valTxt = '';
        if (tAttr === 'inlineStr') {
          var isEl = cell.getElementsByTagName('t')[0];
          valTxt = isEl ? isEl.textContent : '';
        } else {
          var vEl = cell.getElementsByTagName('v')[0];
          var rawV = vEl ? vEl.textContent : '';
          valTxt = (tAttr === 's' && rawV !== '') ? (sharedStrings[Number(rawV)] || '') : rawV;
        }
        rowArr[colIdx] = valTxt;
      }
      tableRows.push(rowArr);
    }

    var hdrIdx = tableRows.findIndex(function (rw) {
      if (!rw) return false;
      var cleaned = rw.map(cleanSpaces);
      return (
        cleaned.indexOf('الرقم المختصر') !== -1 ||
        cleaned.indexOf('رقم الموديل') !== -1 ||
        cleaned.indexOf('رقم الموديل المختصر') !== -1 ||
        cleaned.indexOf('كود الموديل') !== -1 ||
        cleaned.indexOf('ملاحظات') !== -1
      );
    });
    if (hdrIdx === -1) return [];
    return rowsToPullRecords(tableRows[hdrIdx], tableRows.slice(hdrIdx + 1), 'imported_xlsx');
  }

  return {
    toWesternDigits: toWesternDigits,
    parseCardRatio: parseCardRatio,
    cleanSpaces: cleanSpaces,
    normalizeModelNumber: normalizeModelNumber,
    extractRecordModelNumber: extractRecordModelNumber,
    getCardModelNumber: getCardModelNumber,
    normalizeArabicText: normalizeArabicText,
    normalizeColorPreserveMeaning: normalizeColorPreserveMeaning,
    matchesColorQuery: matchesColorQuery,
    parseTranjColorCombo: parseTranjColorCombo,
    normalizeSize: normalizeSize,
    hasKafaaKeyword: hasKafaaKeyword,
    classifyPullNote: classifyPullNote,
    classifyItemStructure: classifyItemStructure,
    enrichPullRecord: enrichPullRecord,
    enrichPullRecords: enrichPullRecords,
    analyzeDuplicates: analyzeDuplicates,
    getModelTypeLabelAr: getModelTypeLabelAr,
    getOpsModelTypeInfo: getOpsModelTypeInfo,
    matchesOpsModelType: matchesOpsModelType,
    countActualSizesInPull: countActualSizesInPull,
    TOTAL_ALREADY_DOUBLES_FULL_TRANJ: TOTAL_ALREADY_DOUBLES_FULL_TRANJ,
    computeRecordUnifiedTotal: computeRecordUnifiedTotal,
    computeOpsTranjX2: computeOpsTranjX2,
    computeRecordProductionAfterTranj: computeRecordProductionAfterTranj,
    summarizePullRecordsTotal: summarizePullRecordsTotal,
    aggregateOperationsProduction: aggregateOperationsProduction,
    summarizeOperationsProduction: summarizeOperationsProduction,
    getOperationsActiveRecords: getOperationsActiveRecords,
    getOperationsDeletionPreviewByDate: getOperationsDeletionPreviewByDate,
    markOperationsRecordsDeleted: markOperationsRecordsDeleted,
    getTemplateLabel: getTemplateLabel,
    normalizeModelRegistry: normalizeModelRegistry,
    classifyKafaaRecord: classifyKafaaRecord,
    doesRecordMatchCardTemplate: doesRecordMatchCardTemplate,
    resolveTargetPackingForRecord: resolveTargetPackingForRecord,
    discoverStandaloneKafaaQueue: discoverStandaloneKafaaQueue,
    createStandaloneKafaaCard: createStandaloneKafaaCard,
    createManualNewModelPackingCard: createManualNewModelPackingCard,
    discoverModelsFromPulls: discoverModelsFromPulls,
    createEmptyBucket: createEmptyBucket,
    accumulateRecordsIntoBuckets: accumulateRecordsIntoBuckets,
    allocateTranjModelRecords: allocateTranjModelRecords,
    computeTranjPackingRow: computeTranjPackingRow,
    computeTshirtPackingRow: computeTshirtPackingRow,
    computePantsPackingRow: computePantsPackingRow,
    computePackingCardState: computePackingCardState,
    aggregateAllPackingCardsTotal: aggregateAllPackingCardsTotal,
    closePackingCard: closePackingCard,
    reopenPackingCard: reopenPackingCard,
    getClosedPackingAlerts: getClosedPackingAlerts,
    getClosedAlertKey: getClosedAlertKey,
    partitionClosedAlertsBySeen: partitionClosedAlertsBySeen,
    markClosedAlertsSeen: markClosedAlertsSeen,
    getClosedModelsView: getClosedModelsView,
    searchPackingCardsByModelNumber: searchPackingCardsByModelNumber,
    resolvePendingWhileClosed: resolvePendingWhileClosed,
    clearPackingLockLog: clearPackingLockLog,
    deletePackingCard: deletePackingCard,
    deletePullRecordsByIds: deletePullRecordsByIds,
    clearPullRecordsByScope: clearPullRecordsByScope,
    deletePostingAuditEntries: deletePostingAuditEntries,
    deleteMultiplePackingCards: deleteMultiplePackingCards,
    deletePackingCardLockLogs: deletePackingCardLockLogs,
    deleteRetainedOpenLogs: deleteRetainedOpenLogs,
    deletePackingColorRows: deletePackingColorRows,
    deleteManualPackingItemsBatch: deleteManualPackingItemsBatch,
    clearPackingCardImages: clearPackingCardImages,
    deleteModelRegistryEntries: deleteModelRegistryEntries,
    createEmptyWorkspaceState: createEmptyWorkspaceState,
    clearAllProgramDataState: clearAllProgramDataState,
    addManualPackingItem: addManualPackingItem,
    updateManualPackingItem: updateManualPackingItem,
    deleteManualPackingItem: deleteManualPackingItem,
    editPackingColorRow: editPackingColorRow,
    deletePackingColorRow: deletePackingColorRow,
    updatePackingCardDetails: updatePackingCardDetails,
    PACKING_IMAGE_MAX_BYTES: PACKING_IMAGE_MAX_BYTES,
    PACKING_IMAGE_ALLOWED_TYPES: PACKING_IMAGE_ALLOWED_TYPES,
    getPackingImageSlotLabel: getPackingImageSlotLabel,
    validatePackingImageFileSpec: validatePackingImageFileSpec,
    findModelRegistryEntry: findModelRegistryEntry,
    resolvePackingCardImageSlot: resolvePackingCardImageSlot,
    resolvePackingCardImages: resolvePackingCardImages,
    setPackingCardCustomImage: setPackingCardCustomImage,
    removePackingCardCustomImage: removePackingCardCustomImage,
    restorePackingCardInheritedImage: restorePackingCardInheritedImage,
    setModelRegistryImage: setModelRegistryImage,
    removeModelRegistryImage: removeModelRegistryImage,
    toLocalDateKey: toLocalDateKey,
    isRecordPosted: isRecordPosted,
    getPendingDailyPulls: getPendingDailyPulls,
    getPostedPulls: getPostedPulls,
    stageDailyPullRecords: stageDailyPullRecords,
    clearPendingDailyPulls: clearPendingDailyPulls,
    previewPostingBatch: previewPostingBatch,
    confirmPostingBatch: confirmPostingBatch,
    canRollbackLastBatch: canRollbackLastBatch,
    rollbackLastBatch: rollbackLastPostingBatch,
    rollbackLastPostingBatch: rollbackLastPostingBatch,
    evaluateOriginalTranj256Comparison: evaluateOriginalTranj256Comparison,
    parsePullCsvText: parsePullCsvText,
    parsePullXlsxArrayBuffer: parsePullXlsxArrayBuffer
  };
});

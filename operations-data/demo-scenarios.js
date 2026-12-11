/**
 * بيانات تجريبية معزولة تمامًا عن بيانات Excel الأصلية لاختبار جميع قواعد التشغيل والحالات الخاصة.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.SpanishOpsDemoData = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var pullRecords = [
    // === اليوم الأول: 2026/11/10 ===
    // 1) موديل 9001 (ترنج تجريبي — صالة 2 — رشيو 4 مقاس 18>12)
    {
      id: 'demo-1', excelRow: null, source: 'demo_test',
      notesRaw: 'ثري شتوي م : (9001)',
      totalPieces: 40, qty: 10, piecesPerTheri: 4, sizeRaw: '12/14/16/18',
      colorRaw: 'أسود / أسود',
      itemNameRaw: 'ثرى ترنج كابيتشو مقفول /اسود/اسود/4 قطع',
      itemCodeRaw: '990209001-101', itemCodeFormatted: '990209001-101',
      shortCode: '9001', groupRaw: 'ترنج كابيتشو مقفول', departmentRaw: 'ترنج شتوى رجالى',
      issuedToRaw: 'مكتبHT', warehouseRaw: 'انتاج ايطاليانو 4 (اسبانية صالة 2)',
      docNo: '99001', docDate: '2026/11/10'
    },
    {
      id: 'demo-2', excelRow: null, source: 'demo_test',
      notesRaw: 'ثري شتوي م : (9001)',
      totalPieces: 24, qty: 6, piecesPerTheri: 4, sizeRaw: '12/14/16/18',
      colorRaw: 'كحلي/كحلي',
      itemNameRaw: 'ثرى ترنج كابتشو مقفول /كحلي/كحلي/4 قطع',
      itemCodeRaw: '990209001-103', itemCodeFormatted: '990209001-103',
      shortCode: '9001', groupRaw: 'ترنج كابتشو مقفول', departmentRaw: 'ترنج شتوى رجالى',
      issuedToRaw: 'مكتبHT', warehouseRaw: 'انتاج ايطاليانو 4 (اسبانية صالة 2)',
      docNo: '99001', docDate: '2026/11/10'
    },
    // اختبار عدم دمج الألوان المختلفة دلاليًا: رمادي vs فضي vs رصاصي
    {
      id: 'demo-3', excelRow: null, source: 'demo_test',
      notesRaw: 'ثري شتوي م : (9001)',
      totalPieces: 16, qty: 4, piecesPerTheri: 4, sizeRaw: '12/14/16/18',
      colorRaw: 'رمادي/رمادي',
      itemNameRaw: 'ثرى ترنج كابتشو مقفول /رمادي/رمادي/4 قطع',
      itemCodeRaw: '990209001-389', itemCodeFormatted: '990209001-389',
      shortCode: '9001', groupRaw: 'ترنج كابيتشو مقفول', departmentRaw: 'ترنج شتوى رجالى',
      issuedToRaw: 'مكتبHT', warehouseRaw: 'انتاج ايطاليانو 4 (اسبانية صالة 2)',
      docNo: '99001', docDate: '2026/11/10'
    },
    {
      id: 'demo-4', excelRow: null, source: 'demo_test',
      notesRaw: 'ثري شتوي م : (9001)',
      totalPieces: 16, qty: 4, piecesPerTheri: 4, sizeRaw: '12/14/16/18',
      colorRaw: 'فضى / فضي',
      itemNameRaw: 'ثرى ترنج كابتشو مقفول /فضي/فضي/4 قطع',
      itemCodeRaw: '990209001-106', itemCodeFormatted: '990209001-106',
      shortCode: '9001', groupRaw: 'ترنج كابيتشو مقفول', departmentRaw: 'ترنج شتوى رجالى',
      issuedToRaw: 'مكتبHT', warehouseRaw: 'انتاج ايطاليانو 4 (اسبانية صالة 2)',
      docNo: '99001', docDate: '2026/11/10'
    },
    {
      id: 'demo-5', excelRow: null, source: 'demo_test',
      notesRaw: 'ثري شتوي م : (9001)',
      totalPieces: 8, qty: 2, piecesPerTheri: 4, sizeRaw: '12/14/16/18',
      colorRaw: 'رصاصي/رصاصي',
      itemNameRaw: 'ثرى ترنج كابتشو مقفول /رصاصي/رصاصي/4 قطع',
      itemCodeRaw: '990209001-542', itemCodeFormatted: '990209001-542',
      shortCode: '9001', groupRaw: 'ترنج كابيتشو مقفول', departmentRaw: 'ترنج شتوى رجالى',
      issuedToRaw: 'مكتبHT', warehouseRaw: 'انتاج ايطاليانو 4 (اسبانية صالة 2)',
      docNo: '99001', docDate: '2026/11/10'
    },

    // اختبار التكرارات المتطابقة (3 صفوف متطابقة تمامًا بكمية 1) -> تدمج حسابيًا إلى 3 قطع دون حذف
    {
      id: 'demo-6', excelRow: null, source: 'demo_test',
      notesRaw: 'مكسر شتوي',
      totalPieces: 1, qty: 1, piecesPerTheri: null, sizeRaw: '12',
      colorRaw: 'اسود',
      itemNameRaw: 'تيشرت كابشتو ترنج',
      itemCodeRaw: '990409001', itemCodeFormatted: '990409001',
      shortCode: '9001', groupRaw: 'تيشرت كابيتشو', departmentRaw: 'تيشيرت شتوى رجالى',
      issuedToRaw: 'مكتبHT', warehouseRaw: 'انتاج ايطاليانو 4 (اسبانية صالة 2)',
      docNo: '99002', docDate: '2026/11/10'
    },
    {
      id: 'demo-7', excelRow: null, source: 'demo_test',
      notesRaw: 'مكسر شتوي',
      totalPieces: 1, qty: 1, piecesPerTheri: null, sizeRaw: '12',
      colorRaw: 'اسود',
      itemNameRaw: 'تيشرت كابشتو ترنج',
      itemCodeRaw: '990409001', itemCodeFormatted: '990409001',
      shortCode: '9001', groupRaw: 'تيشرت كابيتشو', departmentRaw: 'تيشيرت شتوى رجالى',
      issuedToRaw: 'مكتبHT', warehouseRaw: 'انتاج ايطاليانو 4 (اسبانية صالة 2)',
      docNo: '99002', docDate: '2026/11/10'
    },
    {
      id: 'demo-8', excelRow: null, source: 'demo_test',
      notesRaw: 'مكسر شتوي',
      totalPieces: 1, qty: 1, piecesPerTheri: null, sizeRaw: '12',
      colorRaw: 'اسود',
      itemNameRaw: 'تيشرت كابشتو ترنج',
      itemCodeRaw: '990409001', itemCodeFormatted: '990409001',
      shortCode: '9001', groupRaw: 'تيشرت كابيتشو', departmentRaw: 'تيشيرت شتوى رجالى',
      issuedToRaw: 'مكتبHT', warehouseRaw: 'انتاج ايطاليانو 4 (اسبانية صالة 2)',
      docNo: '99002', docDate: '2026/11/10'
    },
    // ملاحظة: على مستوى اللون في الترنج "اسود" هنا لون مفرد للتيشرت vs "اسود/اسود"؛ نختبر "اسود/اسود" لتيشرت الترنج وبنطلون الترنج كما في الترنج
    {
      id: 'demo-9', excelRow: null, source: 'demo_test',
      notesRaw: 'مكسر شتوي',
      totalPieces: 2, qty: 2, piecesPerTheri: null, sizeRaw: '14',
      colorRaw: 'اسود/اسود',
      itemNameRaw: 'بنطلون ترنج',
      itemCodeRaw: '9902009001', itemCodeFormatted: '9902009001',
      shortCode: '9001', groupRaw: 'شروال', departmentRaw: 'بنطلون شتوى رجالى',
      issuedToRaw: 'مكتبHT', warehouseRaw: 'انتاج ايطاليانو 4 (اسبانية صالة 2)',
      docNo: '99002', docDate: '2026/11/10'
    },

    // === اليوم الثاني: 2026/11/11 (اختبار التراكم اليومي + القواعد الخاصة) ===
    {
      id: 'demo-10', excelRow: null, source: 'demo_test',
      notesRaw: 'ثري شتوي م : (9001)',
      totalPieces: 20, qty: 5, piecesPerTheri: 4, sizeRaw: '12/14/16/18',
      colorRaw: 'اسود/اسود',
      itemNameRaw: 'ثرى ترنج كابتشو مقفول /اسود/اسود/4 قطع',
      itemCodeRaw: '990209001-101', itemCodeFormatted: '990209001-101',
      shortCode: '9001', groupRaw: 'ترنج كابيتشو مقفول', departmentRaw: 'ترنج شتوى رجالى',
      issuedToRaw: 'مكتبHT', warehouseRaw: 'انتاج ايطاليانو 4 (اسبانية صالة 2)',
      docNo: '99010', docDate: '2026/11/11'
    },
    // اختبار قاعدة: الترنج الكامل المصنف كفاءة أو درجة يُعامل كمكسر داخل باكينج الترنج دون تقسيمه لقطعتين
    {
      id: 'demo-11', excelRow: null, source: 'demo_test',
      notesRaw: 'كفاءة شتوي',
      totalPieces: 2, qty: 2, piecesPerTheri: null, sizeRaw: '16',
      colorRaw: 'كحلي/كحلي',
      itemNameRaw: 'ترنج كابتشو مقفول',
      itemCodeRaw: '990209001', itemCodeFormatted: '990209001',
      shortCode: '9001', groupRaw: 'ترنج كابيتشو مقفول', departmentRaw: 'ترنج شتوى رجالى',
      issuedToRaw: 'مكتبHT', warehouseRaw: 'انتاج ايطاليانو 4 (اسبانية صالة 2)',
      docNo: '99011', docDate: '2026/11/11'
    },
    {
      id: 'demo-12', excelRow: null, source: 'demo_test',
      notesRaw: 'درجة شتوي',
      totalPieces: 1, qty: 1, piecesPerTheri: null, sizeRaw: '18',
      colorRaw: 'كحلي/كحلي',
      itemNameRaw: 'ترنج كابتشو مقفول',
      itemCodeRaw: '990209001', itemCodeFormatted: '990209001',
      shortCode: '9001', groupRaw: 'ترنج كابيتشو مقفول', departmentRaw: 'ترنج شتوى رجالى',
      issuedToRaw: 'مخزن فاركو درجة صيفى', warehouseRaw: 'انتاج ايطاليانو 4 (اسبانية صالة 2)',
      docNo: '99012', docDate: '2026/11/11'
    },
    // ترنج مكسر كامل طبيعي (1 وحدة = 2 قطعة)
    {
      id: 'demo-13', excelRow: null, source: 'demo_test',
      notesRaw: 'مكسر شتوي',
      totalPieces: 1, qty: 1, piecesPerTheri: null, sizeRaw: '14',
      colorRaw: 'كحلي/كحلي',
      itemNameRaw: 'ترنج كابتشو مقفول',
      itemCodeRaw: '990209001', itemCodeFormatted: '990209001',
      shortCode: '9001', groupRaw: 'ترنج كابيتشو مقفول', departmentRaw: 'ترنج شتوى رجالى',
      issuedToRaw: 'مكتبHT', warehouseRaw: 'انتاج ايطاليانو 4 (اسبانية صالة 2)',
      docNo: '99011', docDate: '2026/11/11'
    },
    // قطعة مفردة من الترنج (بنطلون ترنج درجة + تيشرت ترنج كفاءة) -> تذهب لخانات الدرجة والكفاءة لعدم كونها ترنجًا كاملًا
    {
      id: 'demo-14', excelRow: null, source: 'demo_test',
      notesRaw: 'درجة شتوي',
      totalPieces: 3, qty: 3, piecesPerTheri: null, sizeRaw: '12',
      colorRaw: 'اسود/اسود',
      itemNameRaw: 'بنطلون ترنج',
      itemCodeRaw: '9902009001', itemCodeFormatted: '9902009001',
      shortCode: '9001', groupRaw: 'شروال', departmentRaw: 'بنطلون شتوى رجالى',
      issuedToRaw: 'مخزن فاركو درجة صيفى', warehouseRaw: 'انتاج ايطاليانو 4 (اسبانية صالة 2)',
      docNo: '99012', docDate: '2026/11/11'
    },
    {
      id: 'demo-15', excelRow: null, source: 'demo_test',
      notesRaw: 'كفاءة شتوي',
      totalPieces: 2, qty: 2, piecesPerTheri: null, sizeRaw: '16',
      colorRaw: 'اسود/اسود',
      itemNameRaw: 'تيشرت كابتشو ترنج',
      itemCodeRaw: '990409001', itemCodeFormatted: '990409001',
      shortCode: '9001', groupRaw: 'تيشرت كابيتشو', departmentRaw: 'تيشيرت شتوى رجالى',
      issuedToRaw: 'مكتبHT', warehouseRaw: 'انتاج ايطاليانو 4 (اسبانية صالة 2)',
      docNo: '99011', docDate: '2026/11/11'
    },
    // اختبار استبعاد العينات والديفوهات من الباكينج وإبقائها بالإنتاج الكلي فقط
    {
      id: 'demo-16', excelRow: null, source: 'demo_test',
      notesRaw: 'عينات عدد اكياس المستند = 1',
      totalPieces: 4, qty: 4, piecesPerTheri: null, sizeRaw: '14',
      colorRaw: 'اسود/اسود',
      itemNameRaw: 'ترنج كابتشو مقفول',
      itemCodeRaw: '990209001', itemCodeFormatted: '990209001',
      shortCode: '9001', groupRaw: 'ترنج كابيتشو مقفول', departmentRaw: 'ترنج شتوى رجالى',
      issuedToRaw: 'مكتبHT', warehouseRaw: 'انتاج ايطاليانو 4 (اسبانية صالة 2)',
      docNo: '99013', docDate: '2026/11/11'
    },
    {
      id: 'demo-17', excelRow: null, source: 'demo_test',
      notesRaw: 'ديفوهات مكسر شتوي',
      totalPieces: 2, qty: 2, piecesPerTheri: null, sizeRaw: '16',
      colorRaw: 'كحلي/كحلي',
      itemNameRaw: 'تيشرت كابتشو ترنج',
      itemCodeRaw: '990409001', itemCodeFormatted: '990409001',
      shortCode: '9001', groupRaw: 'تيشرت كابيتشو', departmentRaw: 'تيشيرت شتوى رجالى',
      issuedToRaw: 'مكتبHT', warehouseRaw: 'انتاج ايطاليانو 4 (اسبانية صالة 2)',
      docNo: '99014', docDate: '2026/11/11'
    },
    {
      id: 'demo-18', excelRow: null, source: 'demo_test',
      notesRaw: 'ديفوهات درجة شتوي',
      totalPieces: 3, qty: 3, piecesPerTheri: null, sizeRaw: '18',
      colorRaw: 'رمادي/رمادي',
      itemNameRaw: 'بنطلون ترنج',
      itemCodeRaw: '9902009001', itemCodeFormatted: '9902009001',
      shortCode: '9001', groupRaw: 'شروال', departmentRaw: 'بنطلون شتوى رجالى',
      issuedToRaw: 'مخزن فاركو درجة صيفى', warehouseRaw: 'انتاج ايطاليانو 4 (اسبانية صالة 2)',
      docNo: '99015', docDate: '2026/11/11'
    },

    // === 2) موديل 9002 (تيشرت فرداني تجريبي — صالة 1 — رشيو 5) ===
    {
      id: 'demo-19', excelRow: null, source: 'demo_test',
      notesRaw: 'ثري شتوي م : (9002)',
      totalPieces: 50, qty: 10, piecesPerTheri: 5, sizeRaw: 'M/L/XL/2XL/3XL',
      colorRaw: 'نبيتى',
      itemNameRaw: 'ثرى تيشرت كابتشو سوسته /نبيتي/5 قطع',
      itemCodeRaw: '990509002-12', itemCodeFormatted: '990509002-12',
      shortCode: '9002', groupRaw: 'تيشرت كابيتشو سوسته', departmentRaw: 'تيشيرت شتوى رجالى',
      issuedToRaw: 'مكتبHT', warehouseRaw: 'انتاج ايطاليانو 4 (اسبانية صالة 1)',
      docNo: '99020', docDate: '2026/11/10'
    },
    {
      id: 'demo-20', excelRow: null, source: 'demo_test',
      notesRaw: 'مكسر شتوي',
      totalPieces: 4, qty: 4, piecesPerTheri: null, sizeRaw: 'XL',
      colorRaw: 'نبيتي',
      itemNameRaw: 'تيشرت كابتشو سوسته',
      itemCodeRaw: '990509002', itemCodeFormatted: '990509002',
      shortCode: '9002', groupRaw: 'تيشرت كابيتشو سوسته', departmentRaw: 'تيشيرت شتوى رجالى',
      issuedToRaw: 'مكتبHT', warehouseRaw: 'انتاج ايطاليانو 4 (اسبانية صالة 1)',
      docNo: '99021', docDate: '2026/11/10'
    },
    {
      id: 'demo-21', excelRow: null, source: 'demo_test',
      notesRaw: 'درجة شتوي',
      totalPieces: 2, qty: 2, piecesPerTheri: null, sizeRaw: '2XL',
      colorRaw: 'بنى',
      itemNameRaw: 'تيشرت كابتشو سوسته',
      itemCodeRaw: '990509002', itemCodeFormatted: '990509002',
      shortCode: '9002', groupRaw: 'تيشرت كابيتشو سوسته', departmentRaw: 'تيشيرت شتوى رجالى',
      issuedToRaw: 'مخزن فاركو درجة صيفى', warehouseRaw: 'انتاج ايطاليانو 4 (اسبانية صالة 1)',
      docNo: '99022', docDate: '2026/11/11'
    },

    // === 3) موديل 9003 (بنطلون فرداني تجريبي — صالة 2 — رشيو 5) ===
    {
      id: 'demo-22', excelRow: null, source: 'demo_test',
      notesRaw: 'ثري شتوي م : (9003)',
      totalPieces: 45, qty: 9, piecesPerTheri: 5, sizeRaw: 'M/L/XL/2XL/3XL',
      colorRaw: 'بترولي',
      itemNameRaw: 'ثرى بنطلون فرداني /بترولي/5 قطع',
      itemCodeRaw: '990209003-17', itemCodeFormatted: '990209003-17',
      shortCode: '9003', groupRaw: 'شروال', departmentRaw: 'بنطلون شتوى رجالى',
      issuedToRaw: 'مكتبHT', warehouseRaw: 'انتاج ايطاليانو 4 (اسبانية صالة 2)',
      docNo: '99030', docDate: '2026/11/10'
    },
    {
      id: 'demo-23', excelRow: null, source: 'demo_test',
      notesRaw: 'كفاءة شتوي',
      totalPieces: 3, qty: 3, piecesPerTheri: null, sizeRaw: 'L',
      colorRaw: 'بترولي',
      itemNameRaw: 'بنطلون فرداني',
      itemCodeRaw: '990209003', itemCodeFormatted: '990209003',
      shortCode: '9003', groupRaw: 'شروال', departmentRaw: 'بنطلون شتوى رجالى',
      issuedToRaw: 'مكتبHT', warehouseRaw: 'انتاج ايطاليانو 4 (اسبانية صالة 2)',
      docNo: '99031', docDate: '2026/11/11'
    },
    {
      id: 'demo-24', excelRow: null, source: 'demo_test',
      notesRaw: 'عينات عدد اكياس المستند = 1',
      totalPieces: 2, qty: 2, piecesPerTheri: null, sizeRaw: 'M',
      colorRaw: 'بترولي',
      itemNameRaw: 'بنطلون فرداني',
      itemCodeRaw: '990209003', itemCodeFormatted: '990209003',
      shortCode: '9003', groupRaw: 'شروال', departmentRaw: 'بنطلون شتوى رجالى',
      issuedToRaw: 'مكتبHT', warehouseRaw: 'انتاج ايطاليانو 4 (اسبانية صالة 2)',
      docNo: '99032', docDate: '2026/11/11'
    },

    // === 4) موديل 9004 (موجود في «نواقص الموديلات» — كفاءة تابعة للموديل الأساسي) ===
    {
      id: 'demo-25', excelRow: null, source: 'demo_test',
      notesRaw: 'ثري شتوي م : (9004)',
      totalPieces: 20, qty: 4, piecesPerTheri: 5, sizeRaw: 'M/L/XL/2XL/3XL',
      colorRaw: 'كحلي',
      itemNameRaw: 'ثرى تيشرت بولو تجريبي /كحلي/5 قطع',
      itemCodeRaw: '990509004-03', itemCodeFormatted: '990509004-03',
      shortCode: '9004', groupRaw: 'تيشرت بولو', departmentRaw: 'تيشيرت شتوى رجالى',
      issuedToRaw: 'مكتبHT', warehouseRaw: 'انتاج ايطاليانو 4 (اسبانية صالة 1)',
      docNo: '99040', docDate: '2026/11/10'
    },
    {
      id: 'demo-26', excelRow: null, source: 'demo_test',
      notesRaw: 'كفاءة شتوي',
      totalPieces: 4, qty: 4, piecesPerTheri: null, sizeRaw: 'L',
      colorRaw: 'كحلي',
      itemNameRaw: 'تيشرت بولو تجريبي',
      itemCodeRaw: '990509004', itemCodeFormatted: '990509004',
      shortCode: '9004', groupRaw: 'تيشرت بولو', departmentRaw: 'تيشيرت شتوى رجالى',
      issuedToRaw: 'مكتبHT', warehouseRaw: 'انتاج ايطاليانو 4 (اسبانية صالة 1)',
      docNo: '99041', docDate: '2026/11/11'
    },

    // === 5) موديل 9005 (موجود في «موديلات مكتملة» — كفاءة تابعة للموديل الأساسي) ===
    {
      id: 'demo-27', excelRow: null, source: 'demo_test',
      notesRaw: 'ثري شتوي م : (9005)',
      totalPieces: 25, qty: 5, piecesPerTheri: 5, sizeRaw: 'M/L/XL/2XL/3XL',
      colorRaw: 'أسود',
      itemNameRaw: 'ثرى بنطلون رياضي مكتمل /اسود/5 قطع',
      itemCodeRaw: '990209005-01', itemCodeFormatted: '990209005-01',
      shortCode: '9005', groupRaw: 'شروال', departmentRaw: 'بنطلون شتوى رجالى',
      issuedToRaw: 'مكتبHT', warehouseRaw: 'انتاج ايطاليانو 4 (اسبانية صالة 2)',
      docNo: '99050', docDate: '2026/11/10'
    },
    {
      id: 'demo-28', excelRow: null, source: 'demo_test',
      notesRaw: 'كفاءة شتوي',
      totalPieces: 3, qty: 3, piecesPerTheri: null, sizeRaw: 'XL',
      colorRaw: 'اسود',
      itemNameRaw: 'بنطلون رياضي مكتمل',
      itemCodeRaw: '990209005', itemCodeFormatted: '990209005',
      shortCode: '9005', groupRaw: 'شروال', departmentRaw: 'بنطلون شتوى رجالى',
      issuedToRaw: 'مكتبHT', warehouseRaw: 'انتاج ايطاليانو 4 (اسبانية صالة 2)',
      docNo: '99051', docDate: '2026/11/11'
    },

    // === 6) موديل 9006 (كفاءة مستقلة — غير موجود في «نواقص الموديلات» ولا «موديلات مكتملة») ===
    {
      id: 'demo-29', excelRow: null, source: 'demo_test',
      notesRaw: 'كفاءة شتوي',
      totalPieces: 6, qty: 6, piecesPerTheri: null, sizeRaw: 'M',
      colorRaw: 'رصاصي',
      itemNameRaw: 'سويت شيرت كفاءة مستقلة',
      itemCodeRaw: '990809006', itemCodeFormatted: '990809006',
      shortCode: '9006', groupRaw: 'سويت شيرت', departmentRaw: 'تيشيرت شتوى رجالى',
      issuedToRaw: 'مكتبHT', warehouseRaw: 'انتاج ايطاليانو 4 (اسبانية صالة 1)',
      docNo: '99060', docDate: '2026/11/10'
    },
    {
      id: 'demo-30', excelRow: null, source: 'demo_test',
      notesRaw: 'كفاءة شتوي',
      totalPieces: 4, qty: 4, piecesPerTheri: null, sizeRaw: 'L',
      colorRaw: 'اسود',
      itemNameRaw: 'سويت شيرت كفاءة مستقلة',
      itemCodeRaw: '990809006', itemCodeFormatted: '990809006',
      shortCode: '9006', groupRaw: 'سويت شيرت', departmentRaw: 'تيشيرت شتوى رجالى',
      issuedToRaw: 'مكتبHT', warehouseRaw: 'انتاج ايطاليانو 4 (اسبانية صالة 1)',
      docNo: '99061', docDate: '2026/11/11'
    },

    // === 7) موديل 9007 (موديل متعدد الباكينج — تيشرت + بنطلون مغلقان لاختبار الموديلات المغلقة) ===
    {
      id: 'demo-31', excelRow: null, source: 'demo_test',
      notesRaw: 'ثري شتوي م : (9007)',
      totalPieces: 20, qty: 4, piecesPerTheri: 5, sizeRaw: 'M/L/XL/2XL/3XL',
      colorRaw: 'أبيض',
      itemNameRaw: 'ثرى تيشرت رياضي متعدد /ابيض/5 قطع',
      itemCodeRaw: '990509007-02', itemCodeFormatted: '990509007-02',
      shortCode: '9007', groupRaw: 'تيشرت رياضي', departmentRaw: 'تيشيرت شتوى رجالى',
      issuedToRaw: 'مكتبHT', warehouseRaw: 'انتاج ايطاليانو 4 (اسبانية صالة 1)',
      docNo: '99070', docDate: '2026/11/10'
    },
    {
      id: 'demo-32', excelRow: null, source: 'demo_test',
      notesRaw: 'ثري شتوي م : (9007)',
      totalPieces: 15, qty: 3, piecesPerTheri: 5, sizeRaw: 'M/L/XL/2XL/3XL',
      colorRaw: 'أسود',
      itemNameRaw: 'ثرى بنطلون رياضي متعدد /اسود/5 قطع',
      itemCodeRaw: '990209007-01', itemCodeFormatted: '990209007-01',
      shortCode: '9007', groupRaw: 'شروال', departmentRaw: 'بنطلون شتوى رجالى',
      issuedToRaw: 'مكتبHT', warehouseRaw: 'انتاج ايطاليانو 4 (اسبانية صالة 1)',
      docNo: '99071', docDate: '2026/11/10'
    }
  ];

  var defaultPackingCards = [
    {
      cardId: 'demo-pack-9001',
      shortCode: '9001',
      templateType: 'tranj',
      runNumber: 'T-9001',
      factory: 'اسبانية',
      brand: 'ITALIANO',
      modelName: 'ترنج كابتشو مقفول (تجريبي)',
      sizeRange: '18>12',
      ratio: 4,
      fabric: 'ميلتون فرومستورد (تجريبي)',
      season: 'شتوي',
      status: 'open',
      colorTargets: {
        'اسود/اسود': 65,
        'اسود': 5,
        'كحلي/كحلي': 30,
        'رمادي/رمادي': 20,
        'فضي/فضي': 20,
        'رصاصي/رصاصي': 10
      },
      committedBuckets: {},
      committedExcluded: { samplesPieces: 0, defectBrokenPieces: 0, defectGradePieces: 0, recordsCount: 0 },
      committedAuditNotes: [],
      consumedRecordIds: [],
      closedPendingIds: [],
      ignoredClosedRecordIds: [],
      lockLog: []
    },
    {
      cardId: 'demo-pack-9002',
      shortCode: '9002',
      templateType: 'tshirt',
      runNumber: 'T-9002',
      factory: 'اسبانية',
      brand: 'ITALIANO',
      modelName: 'تيشرت كابتشو سوسته (تجريبي)',
      sizeRange: 'M>3XL',
      ratio: 5,
      fabric: 'ميلتون (تجريبي)',
      season: 'شتوي',
      status: 'open',
      colorTargets: {
        'نبيتي': 55,
        'بني': 10
      },
      committedBuckets: {},
      committedExcluded: { samplesPieces: 0, defectBrokenPieces: 0, defectGradePieces: 0, recordsCount: 0 },
      committedAuditNotes: [],
      consumedRecordIds: [],
      closedPendingIds: [],
      ignoredClosedRecordIds: [],
      lockLog: []
    },
    {
      cardId: 'demo-pack-9003',
      shortCode: '9003',
      templateType: 'pants',
      runNumber: 'T-9003',
      factory: 'اسبانية',
      brand: 'ITALIANO',
      modelName: 'بنطلون فرداني (تجريبي)',
      sizeRange: 'M>3XL',
      ratio: 5,
      fabric: 'ميلتون (تجريبي)',
      season: 'شتوي',
      status: 'open',
      colorTargets: {
        'بترولي': 50
      },
      committedBuckets: {},
      committedExcluded: { samplesPieces: 0, defectBrokenPieces: 0, defectGradePieces: 0, recordsCount: 0 },
      committedAuditNotes: [],
      consumedRecordIds: [],
      closedPendingIds: [],
      ignoredClosedRecordIds: [],
      lockLog: []
    },
    {
      cardId: 'demo-pack-9004',
      shortCode: '9004',
      templateType: 'tshirt',
      runNumber: 'T-9004',
      factory: 'اسبانية',
      brand: 'ITALIANO',
      modelName: 'تيشرت بولو تجريبي (نواقص)',
      sizeRange: 'M>3XL',
      ratio: 5,
      fabric: 'بيكه (تجريبي)',
      season: 'شتوي',
      status: 'open',
      colorTargets: {
        'كحلي': 30
      },
      committedBuckets: {},
      committedExcluded: { samplesPieces: 0, defectBrokenPieces: 0, defectGradePieces: 0, recordsCount: 0 },
      committedAuditNotes: [],
      consumedRecordIds: [],
      closedPendingIds: [],
      ignoredClosedRecordIds: [],
      lockLog: []
    },
    {
      cardId: 'demo-pack-9005',
      shortCode: '9005',
      templateType: 'pants',
      runNumber: 'T-9005',
      factory: 'اسبانية',
      brand: 'ITALIANO',
      modelName: 'بنطلون رياضي مكتمل (تجريبي)',
      sizeRange: 'M>3XL',
      ratio: 5,
      fabric: 'ميلتون (تجريبي)',
      season: 'شتوي',
      status: 'open',
      colorTargets: {
        'اسود': 25
      },
      committedBuckets: {},
      committedExcluded: { samplesPieces: 0, defectBrokenPieces: 0, defectGradePieces: 0, recordsCount: 0 },
      committedAuditNotes: [],
      consumedRecordIds: [],
      closedPendingIds: [],
      ignoredClosedRecordIds: [],
      lockLog: []
    },
    {
      cardId: 'demo-pack-9007-tshirt',
      shortCode: '9007',
      templateType: 'tshirt',
      filterByTemplate: true,
      runNumber: 'T-9007-A',
      factory: 'اسبانية',
      brand: 'ITALIANO',
      modelName: 'طقم رياضي متعدد — تيشرت',
      sizeRange: 'M>3XL',
      ratio: 5,
      fabric: 'ميلتون (تجريبي)',
      season: 'شتوي',
      status: 'closed',
      colorTargets: {
        'ابيض': 20
      },
      committedBuckets: {
        'ابيض': {
          color: 'ابيض',
          targetQty: 20,
          theriPacks: 4,
          brokenTranj: 0, brokenPants: 0, brokenShirt: 0,
          kafaaPants: 0, kafaaShirt: 0, gradePants: 0, gradeShirt: 0,
          brokenSingle: 0, kafaaSingle: 0, gradeSingle: 0,
          fullTranjTreatedAsBrokenCount: 0,
          hasRemnantTheri: false,
          sourceDocs: ['99070'],
          sourceDates: ['2026/11/10'],
          ratioMismatches: []
        }
      },
      committedExcluded: { samplesPieces: 0, defectBrokenPieces: 0, defectGradePieces: 0, recordsCount: 0 },
      committedAuditNotes: [],
      consumedRecordIds: ['demo-31'],
      closedPendingIds: [],
      ignoredClosedRecordIds: [],
      lastClosedAt: '2026-11-11T16:30:00.000Z',
      lastClosedBy: 'محمد أشرف',
      lockLog: [
        {
          id: 'log-9007-tshirt-close',
          action: 'close',
          actionLabel: 'إغلاق الباكينج',
          at: '2026-11-11T16:30:00.000Z',
          userName: 'محمد أشرف',
          role: 'admin',
          totalOutputPieces: 20,
          theriPacks: 4
        }
      ]
    },
    {
      cardId: 'demo-pack-9007-pants',
      shortCode: '9007',
      templateType: 'pants',
      filterByTemplate: true,
      runNumber: 'T-9007-B',
      factory: 'اسبانية',
      brand: 'ITALIANO',
      modelName: 'طقم رياضي متعدد — بنطلون',
      sizeRange: 'M>3XL',
      ratio: 5,
      fabric: 'ميلتون (تجريبي)',
      season: 'شتوي',
      status: 'closed',
      colorTargets: {
        'اسود': 15
      },
      committedBuckets: {
        'اسود': {
          color: 'اسود',
          targetQty: 15,
          theriPacks: 3,
          brokenTranj: 0, brokenPants: 0, brokenShirt: 0,
          kafaaPants: 0, kafaaShirt: 0, gradePants: 0, gradeShirt: 0,
          brokenSingle: 0, kafaaSingle: 0, gradeSingle: 0,
          fullTranjTreatedAsBrokenCount: 0,
          hasRemnantTheri: false,
          sourceDocs: ['99071'],
          sourceDates: ['2026/11/10'],
          ratioMismatches: []
        }
      },
      committedExcluded: { samplesPieces: 0, defectBrokenPieces: 0, defectGradePieces: 0, recordsCount: 0 },
      committedAuditNotes: [],
      consumedRecordIds: ['demo-32'],
      closedPendingIds: [],
      ignoredClosedRecordIds: [],
      lastClosedAt: '2026-11-11T16:45:00.000Z',
      lastClosedBy: 'سارة داتا إنتري',
      lockLog: [
        {
          id: 'log-9007-pants-close',
          action: 'close',
          actionLabel: 'إغلاق الباكينج',
          at: '2026-11-11T16:45:00.000Z',
          userName: 'سارة داتا إنتري',
          role: 'data_entry',
          totalOutputPieces: 15,
          theriPacks: 3
        }
      ]
    }
  ];

  var shortageModels = [
    {
      shortCode: '9001',
      modelName: 'ترنج كابتشو مقفول (تجريبي)',
      note: 'نواقص -34 قطعة',
      images: {
        cuttingOrder: {
          mediaId: 'asset-demo-cutting-9001',
          url: './operations-assets/demo-cutting-9001.png',
          fileName: 'اذن-قص-9001.png',
          mimeType: 'image/png',
          sizeBytes: 1200,
          sourceOrigin: 'model_card',
          updatedAt: '2026-11-10T09:00:00.000Z',
          updatedBy: 'بيانات الموديل'
        },
        modelPhoto: {
          mediaId: 'asset-sample-tranj-256',
          url: './operations-assets/sample-tranj-256.jpeg',
          fileName: 'صورة-موديل-9001.jpeg',
          mimeType: 'image/jpeg',
          sizeBytes: 408811,
          sourceOrigin: 'model_card',
          updatedAt: '2026-11-10T09:00:00.000Z',
          updatedBy: 'بيانات الموديل'
        }
      }
    },
    { shortCode: '9002', modelName: 'تيشرت كابتشو سوسته (تجريبي)', note: 'نواقص -9 قطع', images: { cuttingOrder: null, modelPhoto: null } },
    { shortCode: '9003', modelName: 'بنطلون فرداني (تجريبي)', note: 'نواقص -2 قطعة', images: { cuttingOrder: null, modelPhoto: null } },
    { shortCode: '9004', modelName: 'تيشرت بولو تجريبي (نواقص)', note: 'نواقص -6 قطع', images: { cuttingOrder: null, modelPhoto: null } }
  ];

  var completedModels = [
    { shortCode: '9005', modelName: 'بنطلون رياضي مكتمل (تجريبي)', note: 'مكتمل قبل إضافة الكفاءة التابعة', images: { cuttingOrder: null, modelPhoto: null } },
    {
      shortCode: '9007',
      modelName: 'طقم رياضي متعدد (تيشرت + بنطلون)',
      note: 'مكتمل ومغلق',
      images: {
        cuttingOrder: {
          mediaId: 'asset-demo-cutting-9007',
          url: './operations-assets/demo-cutting-9007.png',
          fileName: 'اذن-قص-9007.png',
          mimeType: 'image/png',
          sizeBytes: 1200,
          sourceOrigin: 'model_card',
          updatedAt: '2026-11-11T10:00:00.000Z',
          updatedBy: 'بيانات الموديل'
        },
        modelPhoto: {
          mediaId: 'asset-demo-model-9007',
          url: './operations-assets/demo-model-9007.png',
          fileName: 'صورة-موديل-9007.png',
          mimeType: 'image/png',
          sizeBytes: 1200,
          sourceOrigin: 'model_card',
          updatedAt: '2026-11-11T10:00:00.000Z',
          updatedBy: 'بيانات الموديل'
        }
      }
    }
  ];

  return {
    pullRecords: pullRecords,
    defaultPackingCards: defaultPackingCards,
    shortageModels: shortageModels,
    completedModels: completedModels
  };
});

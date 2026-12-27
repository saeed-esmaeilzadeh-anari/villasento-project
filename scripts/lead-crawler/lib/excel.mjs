/**
 * Excel export (exceljs) — RTL sheet with styled Persian headers.
 */
import ExcelJS from 'exceljs';

const COLUMNS = [
  { header: 'منبع', key: 'source', width: 10 },
  { header: 'کد آگهی', key: 'code', width: 18 },
  { header: 'عنوان', key: 'title', width: 42 },
  { header: 'شهر', key: 'city', width: 14 },
  { header: 'محله / منطقه', key: 'district', width: 18 },
  { header: 'دسته‌بندی', key: 'category', width: 22 },
  { header: 'زمان ثبت آگهی', key: 'postedAt', width: 26 },
  { header: 'قیمت', key: 'priceText', width: 18 },
  { header: 'قیمت (عدد)', key: 'priceAmount', width: 16, styleNum: true },
  { header: 'مشخصات پیش‌فرض', key: 'attributes', width: 46 },
  { header: 'توضیحات آگهی‌دهنده', key: 'description', width: 60 },
  { header: 'شماره تماس', key: 'phones', width: 20 },
  { header: 'وضعیت تماس', key: 'phoneStatus', width: 16 },
  { header: 'لینک آگهی', key: 'link', width: 34 },
  { header: 'فایل‌های عکس', key: 'imageFiles', width: 30 },
];

const PHONE_STATUS_FA = {
  ok: 'دریافت شد',
  masked: 'نیمه‌مخفی (لیست شیپور)',
  detail_error: 'خطا در خواندن جزئیات شیپور',
  login_required: 'نیاز به کوکی حساب دیوار',
  captcha_required: 'نیاز به تأیید کپچا (دستی)',
  no_contact: 'بدون دکمه تماس',
  not_available: 'در دسترس نبود',
  contact_endpoint_not_found: 'خطای 404 سرویس تماس دیوار (بررسی نشست/API)',
  blocked: 'مسدود',
};

export function phoneStatusFa(reason) {
  return PHONE_STATUS_FA[reason] || reason || '';
}

export async function writeLeadsXlsx(filePath, rows, meta = {}) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'VillaSento Lead Crawler';
  wb.created = new Date();

  const ws = wb.addWorksheet('آگهی‌ها', {
    views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }],
  });
  ws.columns = COLUMNS;

  for (const r of rows) {
    ws.addRow({
      source: r.source === 'divar' ? 'دیوار' : r.source === 'sheypoor' ? 'شیپور' : r.source,
      code: r.code,
      title: r.title,
      city: r.city || '',
      district: r.district || r.location || '',
      category: r.categoryPersian || r.category || r.categoryName || '',
      postedAt: r.postedAt || '',
      priceText: r.priceText || '',
      priceAmount: r.priceAmount ?? null,
      attributes: (r.attributes || []).map((a) => `${a.k}: ${a.v}`).join('\n'),
      description: r.description || '',
      phones: (r.phones || []).join(' ، '),
      phoneStatus: phoneStatusFa(r.phoneStatus),
      link: r.link || '',
      imageFiles: (r.imageFiles || []).join('\n'),
    });
  }

  // header styling
  const header = ws.getRow(1);
  header.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F5132' } };
  header.alignment = { vertical: 'middle', horizontal: 'center' };
  header.height = 24;

  // body alignment / wrapping (cells addressed by column index — exceljs getCell takes numbers)
  const colIdx = {};
  COLUMNS.forEach((c, idx) => {
    colIdx[c.key] = idx + 1;
  });
  const wrapIdx = ['attributes', 'description', 'imageFiles', 'title', 'postedAt'].map((k) => colIdx[k]);
  for (let i = 2; i <= ws.rowCount; i++) {
    const row = ws.getRow(i);
    row.alignment = { vertical: 'top', horizontal: 'right' };
    for (const idx of wrapIdx) {
      row.getCell(idx).alignment = { vertical: 'top', horizontal: 'right', wrapText: true };
    }
    const priceCell = row.getCell(colIdx.priceAmount);
    if (typeof priceCell.value === 'number') priceCell.numFmt = '#,##0';
  }

  ws.autoFilter = { from: 'A1', to: colLetter(COLUMNS.length) };
  ws.pageSetup = { orientation: 'landscape', fitToPage: true };

  await wb.xlsx.writeFile(filePath);
  return filePath;
}

/** column number -> Excel letter (1..26) */
function colLetter(n) {
  return String.fromCharCode(64 + n);
}

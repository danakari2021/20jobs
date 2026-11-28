/**
 * The industry template engine.
 *
 * Twenty templates share ONE core architecture: a template only declares what
 * differs — navigation, dashboard metrics, extra product fields, enabled
 * payment methods, terminology and starter catalog. Nothing here is a separate
 * codebase, so switching templates never touches a tenant's existing records.
 */
import type { Locale } from './locales';
import type { PaymentMethodKey } from './permissions';

export type ModuleKey =
  | 'dashboard'
  | 'pos'
  | 'products'
  | 'inventory'
  | 'sales'
  | 'purchases'
  | 'cash'
  | 'expenses'
  | 'finance'
  | 'reports'
  | 'storefront'
  | 'settings';

export type MetricKey =
  | 'revenue'
  | 'salesCount'
  | 'grossProfit'
  | 'lowStock'
  | 'paymentMix'
  | 'topProducts'
  | 'recentSales'
  | 'avgBasket';

export type TermKey =
  | 'products'
  | 'services'
  | 'menu'
  | 'items'
  | 'parts'
  | 'medicines'
  | 'garments'
  | 'books';

export type FieldType = 'text' | 'number' | 'select';

export interface ProductField {
  key: string;
  labelKey: string;
  type: FieldType;
  options?: string[];
  suffix?: string;
}

export type StarterTuple = [en: string, fa: string, ckb: string, ar: string, usd: number, unit?: string];

export interface IndustryTemplate {
  key: string;
  name: string;
  names: Record<Locale, string>;
  icon: string;
  accent: string;
  accent2: string;
  modules: ModuleKey[];
  metrics: MetricKey[];
  term: TermKey;
  productFields: ProductField[];
  payments: PaymentMethodKey[];
  delivery: boolean;
  weightBased: boolean;
  barcode: boolean;
  starter: StarterTuple[];
}

/** Field labels shared across templates (kept out of the templates themselves). */
export const FIELD_LABELS: Record<string, Record<Locale, string>> = {
  brand: { en: 'Brand', fa: 'برند', ckb: 'براند', ar: 'العلامة التجارية' },
  size: { en: 'Size', fa: 'اندازه', ckb: 'قەبارە', ar: 'المقاس' },
  color: { en: 'Color', fa: 'رنگ', ckb: 'ڕەنگ', ar: 'اللون' },
  material: { en: 'Material', fa: 'جنس', ckb: 'کەرەستە', ar: 'الخامة' },
  dimensions: { en: 'Dimensions', fa: 'ابعاد', ckb: 'ڕەهەند', ar: 'الأبعاد' },
  weight: { en: 'Weight (g)', fa: 'وزن (گرم)', ckb: 'کێش (گرام)', ar: 'الوزن (غرام)' },
  metal: { en: 'Metal', fa: 'فلز', ckb: 'کانزا', ar: 'المعدن' },
  purity: { en: 'Purity', fa: 'عیار', ckb: 'پاکی', ar: 'النقاء' },
  stone: { en: 'Stone', fa: 'سنگ', ckb: 'بەرد', ar: 'الحجر' },
  batch: { en: 'Batch', fa: 'شماره بچ', ckb: 'بەچ', ar: 'الدفعة' },
  expiry: { en: 'Expiry date', fa: 'تاریخ انقضا', ckb: 'بەرواری بەسەرچوون', ar: 'تاريخ الانتهاء' },
  dosage: { en: 'Dosage form', fa: 'شکل دارو', ckb: 'شێوازی دەرمان', ar: 'شكل الدواء' },
  shade: { en: 'Shade', fa: 'رنگ', ckb: 'ڕەنگ', ar: 'الدرجة' },
  volume: { en: 'Volume (ml)', fa: 'حجم (میلی‌لیتر)', ckb: 'قەبارە (ملم)', ar: 'الحجم (مل)' },
  isbn: { en: 'ISBN', fa: 'شابک', ckb: 'ISBN', ar: 'ISBN' },
  author: { en: 'Author', fa: 'نویسنده', ckb: 'نووسەر', ar: 'المؤلف' },
  publisher: { en: 'Publisher', fa: 'ناشر', ckb: 'بڵاوکەرەوە', ar: 'الناشر' },
  grade: { en: 'Grade level', fa: 'پایه تحصیلی', ckb: 'پۆل', ar: 'الصف' },
  oem: { en: 'OEM reference', fa: 'کد اصلی', ckb: 'کۆدی OEM', ar: 'رقم OEM' },
  compatibility: { en: 'Vehicle compatibility', fa: 'سازگاری خودرو', ckb: 'گونجاوی ئۆتۆمبێل', ar: 'توافق المركبة' },
  imei: { en: 'IMEI / serial', fa: 'IMEI / سریال', ckb: 'IMEI / زنجیرە', ar: 'IMEI / التسلسلي' },
  warranty: { en: 'Warranty (months)', fa: 'گارانتی (ماه)', ckb: 'گەرەنتی (مانگ)', ar: 'الضمان (شهر)' },
  condition: { en: 'Condition', fa: 'وضعیت', ckb: 'دۆخ', ar: 'الحالة' },
  duration: { en: 'Duration (min)', fa: 'مدت (دقیقه)', ckb: 'ماوە (خولەک)', ar: 'المدة (دقيقة)' },
  finish: { en: 'Finishing', fa: 'خدمات تکمیلی', ckb: 'تەواوکاری', ar: 'التشطيب' },
  deviceType: { en: 'Device type', fa: 'نوع دستگاه', ckb: 'جۆری ئامێر', ar: 'نوع الجهاز' },
  mileage: { en: 'Mileage (km)', fa: 'کارکرد (کیلومتر)', ckb: 'ڕێپیمایی (کم)', ar: 'المسافة (كم)' },
};

const CORE_MODULES: ModuleKey[] = [
  'dashboard',
  'pos',
  'products',
  'inventory',
  'sales',
  'purchases',
  'cash',
  'expenses',
  'finance',
  'reports',
  'storefront',
  'settings',
];
/** Service businesses sell time and skills: no warehouse, no purchasing. */
const SERVICE_MODULES: ModuleKey[] = [
  'dashboard',
  'pos',
  'products',
  'sales',
  'cash',
  'expenses',
  'finance',
  'reports',
  'storefront',
  'settings',
];

function tpl(t: IndustryTemplate): IndustryTemplate {
  return t;
}

export const INDUSTRIES: IndustryTemplate[] = [
  tpl({
    key: 'grocery',
    name: 'Grocery & Supermarket',
    names: { en: 'Grocery & Supermarket', fa: 'خواربار و سوپرمارکت', ckb: 'خواردەمەنی و سوپەرمارکێت', ar: 'بقالة وسوبرماركت' },
    icon: '🛒',
    accent: '#3ddc97',
    accent2: '#0ea5e9',
    modules: CORE_MODULES,
    metrics: ['revenue', 'salesCount', 'grossProfit', 'lowStock', 'paymentMix', 'topProducts', 'recentSales'],
    term: 'items',
    productFields: [
      { key: 'brand', labelKey: 'brand', type: 'text' },
      { key: 'weight', labelKey: 'weight', type: 'number', suffix: 'g' },
      { key: 'expiry', labelKey: 'expiry', type: 'text' },
    ],
    payments: ['cash', 'card', 'wallet', 'credit'],
    delivery: true,
    weightBased: true,
    barcode: true,
    starter: [
      ['Basmati rice 5kg', 'برنج باسماتی ۵ کیلو', 'برنجی باسماتی ٥ کیلۆ', 'أرز بسمتي ٥ كغم', 6.5, 'bag'],
      ['Sunflower oil 1L', 'روغن آفتابگردان ۱ لیتری', 'زەیتی خۆرە ١ لیتر', 'زيت عباد الشمس ١ لتر', 2.2, 'bottle'],
      ['Fresh milk 1L', 'شیر تازه ۱ لیتری', 'شیری تازە ١ لیتر', 'حليب طازج ١ لتر', 1.15, 'carton'],
    ],
  }),
  tpl({
    key: 'fashion',
    name: 'Fashion & Clothing',
    names: { en: 'Fashion & Clothing', fa: 'پوشاک و مد', ckb: 'جلوبەرگ و مۆدە', ar: 'أزياء وملابس' },
    icon: '👗',
    accent: '#f472b6',
    accent2: '#a78bfa',
    modules: CORE_MODULES,
    metrics: ['revenue', 'salesCount', 'grossProfit', 'topProducts', 'paymentMix', 'recentSales'],
    term: 'garments',
    productFields: [
      { key: 'size', labelKey: 'size', type: 'select', options: ['XS', 'S', 'M', 'L', 'XL', 'XXL'] },
      { key: 'color', labelKey: 'color', type: 'text' },
      { key: 'material', labelKey: 'material', type: 'text' },
      { key: 'brand', labelKey: 'brand', type: 'text' },
    ],
    payments: ['cash', 'card', 'transfer', 'credit', 'installment'],
    delivery: true,
    weightBased: false,
    barcode: true,
    starter: [
      ['Cotton t-shirt', 'تی‌شرت نخی', 'تیشێرتی لۆکە', 'تيشيرت قطني', 14, 'piece'],
      ['Denim jeans', 'شلوار جین', 'جینی جینز', 'بنطال جينز', 32, 'piece'],
      ['Summer dress', 'پیراهن تابستانی', 'کراسی هاوینە', 'فستان صيفي', 45, 'piece'],
    ],
  }),
  tpl({
    key: 'mobile',
    name: 'Mobile Phones & Accessories',
    names: { en: 'Mobile Phones & Accessories', fa: 'موبایل و لوازم جانبی', ckb: 'مۆبایل و پێداویستی', ar: 'هواتف وملحقاتها' },
    icon: '📱',
    accent: '#60a5fa',
    accent2: '#22d3ee',
    modules: CORE_MODULES,
    metrics: ['revenue', 'salesCount', 'grossProfit', 'lowStock', 'topProducts', 'recentSales'],
    term: 'items',
    productFields: [
      { key: 'brand', labelKey: 'brand', type: 'text' },
      { key: 'imei', labelKey: 'imei', type: 'text' },
      { key: 'warranty', labelKey: 'warranty', type: 'number' },
      { key: 'condition', labelKey: 'condition', type: 'select', options: ['new', 'used', 'refurbished'] },
    ],
    payments: ['cash', 'card', 'transfer', 'installment', 'credit'],
    delivery: true,
    weightBased: false,
    barcode: true,
    starter: [
      ['Smartphone 128GB', 'گوشی هوشمند ۱۲۸ گیگ', 'مۆبایلی زیرەک ١٢٨ گێگ', 'هاتف ذكي ١٢٨ جيجا', 260, 'piece'],
      ['Fast charger 25W', 'شارژر سریع ۲۵ وات', 'چارجەری خێرا ٢٥ وات', 'شاحن سريع ٢٥ واط', 9, 'piece'],
      ['Tempered glass', 'گلس محافظ', 'شووشەی پارێزەر', 'زجاج حماية', 1.5, 'piece'],
    ],
  }),
  tpl({
    key: 'appliances',
    name: 'Home Appliances & Electronics',
    names: { en: 'Home Appliances & Electronics', fa: 'لوازم خانگی و الکترونیک', ckb: 'کەلوپەلی ماڵ و ئەلیکترۆنی', ar: 'أجهزة منزلية وإلكترونيات' },
    icon: '📺',
    accent: '#38bdf8',
    accent2: '#818cf8',
    modules: CORE_MODULES,
    metrics: ['revenue', 'salesCount', 'grossProfit', 'lowStock', 'paymentMix', 'recentSales'],
    term: 'items',
    productFields: [
      { key: 'brand', labelKey: 'brand', type: 'text' },
      { key: 'imei', labelKey: 'imei', type: 'text' },
      { key: 'warranty', labelKey: 'warranty', type: 'number' },
      { key: 'dimensions', labelKey: 'dimensions', type: 'text' },
    ],
    payments: ['cash', 'card', 'transfer', 'installment', 'credit'],
    delivery: true,
    weightBased: false,
    barcode: true,
    starter: [
      ['Refrigerator 400L', 'یخچال ۴۰۰ لیتری', 'سەلاجە ٤٠٠ لیتر', 'ثلاجة ٤٠٠ لتر', 620, 'piece'],
      ['Washing machine 8kg', 'ماشین لباسشویی ۸ کیلو', 'مەشینی جلشۆر ٨ کیلۆ', 'غسالة ٨ كغم', 430, 'piece'],
      ['Microwave oven', 'مایکروویو', 'مایکرۆوەیڤ', 'فرن مايكروويف', 120, 'piece'],
    ],
  }),
  tpl({
    key: 'jewelry',
    name: 'Jewelry & Precious Metals',
    names: { en: 'Jewelry & Precious Metals', fa: 'طلا و جواهر', ckb: 'زێڕ و گەوهەر', ar: 'مجوهرات ومعادن نفيسة' },
    icon: '💎',
    accent: '#fbbf24',
    accent2: '#f59e0b',
    modules: CORE_MODULES,
    metrics: ['revenue', 'salesCount', 'grossProfit', 'topProducts', 'recentSales'],
    term: 'items',
    productFields: [
      { key: 'metal', labelKey: 'metal', type: 'select', options: ['gold', 'silver', 'platinum'] },
      { key: 'purity', labelKey: 'purity', type: 'text' },
      { key: 'weight', labelKey: 'weight', type: 'number', suffix: 'g' },
      { key: 'stone', labelKey: 'stone', type: 'text' },
    ],
    payments: ['cash', 'card', 'transfer'],
    delivery: false,
    weightBased: true,
    barcode: false,
    starter: [
      ['18K gold ring', 'انگشتر طلا ۱۸ عیار', 'ئەنگوستیلەی زێڕ ١٨', 'خاتم ذهب عيار ١٨', 310, 'piece'],
      ['Silver necklace', 'گردنبند نقره', 'ملوانکەی زیو', 'قلادة فضية', 48, 'piece'],
      ['Gold bracelet', 'دستبند طلا', 'بازنی زێڕ', 'سوار ذهب', 520, 'piece'],
    ],
  }),
  tpl({
    key: 'cosmetics',
    name: 'Cosmetics, Personal Care & Perfumes',
    names: { en: 'Cosmetics, Personal Care & Perfumes', fa: 'لوازم آرایشی و عطر', ckb: 'جوانکاری و بۆن', ar: 'مستحضرات تجميل وعطور' },
    icon: '💄',
    accent: '#f472b6',
    accent2: '#fb7185',
    modules: CORE_MODULES,
    metrics: ['revenue', 'salesCount', 'grossProfit', 'lowStock', 'topProducts', 'paymentMix'],
    term: 'products',
    productFields: [
      { key: 'brand', labelKey: 'brand', type: 'text' },
      { key: 'shade', labelKey: 'shade', type: 'text' },
      { key: 'volume', labelKey: 'volume', type: 'number' },
      { key: 'batch', labelKey: 'batch', type: 'text' },
      { key: 'expiry', labelKey: 'expiry', type: 'text' },
    ],
    payments: ['cash', 'card', 'wallet', 'transfer'],
    delivery: true,
    weightBased: false,
    barcode: true,
    starter: [
      ['Perfume 50ml', 'عطر ۵۰ میلی‌لیتر', 'بۆنی ٥٠ ملم', 'عطر ٥٠ مل', 38, 'bottle'],
      ['Face cream 50ml', 'کرم صورت ۵۰ میلی‌لیتر', 'کرێمی دەموچاو ٥٠ ملم', 'كريم وجه ٥٠ مل', 16, 'jar'],
      ['Lipstick', 'رژ لب', 'لیپستیک', 'أحمر شفاه', 8, 'piece'],
    ],
  }),
  tpl({
    key: 'pharmacy',
    name: 'Pharmacy & Medical Supplies',
    names: { en: 'Pharmacy & Medical Supplies', fa: 'داروخانه و لوازم پزشکی', ckb: 'دەرمانخانە و پێداویستی پزیشکی', ar: 'صيدلية ومستلزمات طبية' },
    icon: '💊',
    accent: '#34d399',
    accent2: '#22d3ee',
    modules: CORE_MODULES,
    metrics: ['revenue', 'salesCount', 'lowStock', 'topProducts', 'recentSales'],
    term: 'medicines',
    productFields: [
      { key: 'batch', labelKey: 'batch', type: 'text' },
      { key: 'expiry', labelKey: 'expiry', type: 'text' },
      { key: 'dosage', labelKey: 'dosage', type: 'select', options: ['tablet', 'syrup', 'capsule', 'injection', 'cream'] },
      { key: 'volume', labelKey: 'volume', type: 'number' },
    ],
    payments: ['cash', 'card', 'wallet', 'credit'],
    delivery: false,
    weightBased: false,
    barcode: true,
    starter: [
      ['Paracetamol 500mg', 'استامینوفن ۵۰۰ میلی‌گرم', 'پاراسیتامۆل ٥٠٠ ملگ', 'باراسيتامول ٥٠٠ ملغ', 1.2, 'box'],
      ['Vitamin C 1000mg', 'ویتامین ث ۱۰۰۰', 'ڤیتامین سی ١٠٠٠', 'فيتامين سي ١٠٠٠', 4.5, 'box'],
      ['Surgical mask (50)', 'ماسک جراحی (۵۰ عددی)', 'ماسکی نەشتەرگەری (٥٠)', 'كمامة جراحية (٥٠)', 3.8, 'box'],
    ],
  }),
  tpl({
    key: 'hardware',
    name: 'Hardware, Construction & Plumbing',
    names: { en: 'Hardware, Construction & Plumbing', fa: 'ابزار، مصالح ساختمانی و لوله‌کشی', ckb: 'ئامراز و کەرەستەی بیناسازی', ar: 'أدوات ومواد بناء وسباكة' },
    icon: '🔧',
    accent: '#fb923c',
    accent2: '#f59e0b',
    modules: CORE_MODULES,
    metrics: ['revenue', 'salesCount', 'grossProfit', 'lowStock', 'topProducts', 'recentSales'],
    term: 'items',
    productFields: [
      { key: 'brand', labelKey: 'brand', type: 'text' },
      { key: 'dimensions', labelKey: 'dimensions', type: 'text' },
      { key: 'material', labelKey: 'material', type: 'text' },
    ],
    payments: ['cash', 'card', 'transfer', 'credit'],
    delivery: true,
    weightBased: true,
    barcode: true,
    starter: [
      ['Cement bag 50kg', 'کیسه سیمان ۵۰ کیلو', 'کیسی سیمان ٥٠ کیلۆ', 'كيس سمنت ٥٠ كغم', 7.5, 'bag'],
      ['PVC pipe 2m', 'لوله پی‌وی‌سی ۲ متری', 'بۆری PVC ٢ مەتر', 'أنبوب PVC ٢ م', 3.2, 'piece'],
      ['Cordless drill', 'دریل شارژی', 'دریلی بێتەل', 'مثقاب لاسلكي', 58, 'piece'],
    ],
  }),
  tpl({
    key: 'autoparts',
    name: 'Auto Spare Parts',
    names: { en: 'Auto Spare Parts', fa: 'قطعات یدکی خودرو', ckb: 'پارچەی ئۆتۆمبێل', ar: 'قطع غيار السيارات' },
    icon: '🚗',
    accent: '#94a3b8',
    accent2: '#38bdf8',
    modules: CORE_MODULES,
    metrics: ['revenue', 'salesCount', 'grossProfit', 'lowStock', 'topProducts', 'recentSales'],
    term: 'parts',
    productFields: [
      { key: 'oem', labelKey: 'oem', type: 'text' },
      { key: 'compatibility', labelKey: 'compatibility', type: 'text' },
      { key: 'brand', labelKey: 'brand', type: 'text' },
      { key: 'condition', labelKey: 'condition', type: 'select', options: ['new', 'used', 'rebuilt'] },
    ],
    payments: ['cash', 'card', 'transfer', 'credit'],
    delivery: true,
    weightBased: false,
    barcode: true,
    starter: [
      ['Oil filter', 'فیلتر روغن', 'فیلتەری زەیت', 'فلتر زيت', 5.5, 'piece'],
      ['Brake pads (front)', 'لنت ترمز جلو', 'لێنتی برێک (پێشەوە)', 'فحمات فرامل أمامية', 22, 'set'],
      ['Battery 70Ah', 'باتری ۷۰ آمپر', 'باتری ٧٠ ئەمپێر', 'بطارية ٧٠ أمبير', 78, 'piece'],
    ],
  }),
  tpl({
    key: 'books',
    name: 'Books & Stationery',
    names: { en: 'Books & Stationery', fa: 'کتاب و لوازم‌التحریر', ckb: 'کتێب و نووسینگە', ar: 'كتب وقرطاسية' },
    icon: '📚',
    accent: '#a78bfa',
    accent2: '#60a5fa',
    modules: CORE_MODULES,
    metrics: ['revenue', 'salesCount', 'grossProfit', 'lowStock', 'topProducts', 'recentSales'],
    term: 'books',
    productFields: [
      { key: 'isbn', labelKey: 'isbn', type: 'text' },
      { key: 'author', labelKey: 'author', type: 'text' },
      { key: 'publisher', labelKey: 'publisher', type: 'text' },
      { key: 'grade', labelKey: 'grade', type: 'text' },
    ],
    payments: ['cash', 'card', 'wallet'],
    delivery: true,
    weightBased: false,
    barcode: true,
    starter: [
      ['Notebook A4', 'دفتر A4', 'دەفتەری A4', 'دفتر A4', 2.5, 'piece'],
      ['Ballpoint pen', 'خودکار', 'قەڵەم', 'قلم حبر', 0.6, 'piece'],
      ['Mathematics textbook', 'کتاب ریاضی', 'کتێبی بیرکاری', 'كتاب الرياضيات', 12, 'piece'],
    ],
  }),
  tpl({
    key: 'restaurant',
    name: 'Restaurant & Cafe',
    names: { en: 'Restaurant & Cafe', fa: 'رستوران و کافه', ckb: 'چێشتخانە و کافێ', ar: 'مطعم ومقهى' },
    icon: '🍽️',
    accent: '#f97316',
    accent2: '#ef4444',
    modules: CORE_MODULES,
    metrics: ['revenue', 'salesCount', 'grossProfit', 'topProducts', 'paymentMix', 'recentSales'],
    term: 'menu',
    productFields: [
      { key: 'duration', labelKey: 'duration', type: 'number' },
      { key: 'volume', labelKey: 'volume', type: 'number' },
    ],
    payments: ['cash', 'card', 'wallet', 'credit'],
    delivery: true,
    weightBased: false,
    barcode: false,
    starter: [
      ['Chicken shawarma', 'شاورما مرغ', 'شاورمای مریشک', 'شاورما دجاج', 4.5, 'plate'],
      ['Espresso', 'اسپرسو', 'ئێسپرێسۆ', 'إسبريسو', 1.8, 'cup'],
      ['Mixed grill', 'کباب مخلوط', 'برژاوەی تێکەڵ', 'مشاوي مشكلة', 11, 'plate'],
    ],
  }),
  tpl({
    key: 'bakery',
    name: 'Bakery & Pastry',
    names: { en: 'Bakery & Pastry', fa: 'نانوایی و قنادی', ckb: 'نانەوایی و شیرینی', ar: 'مخبز وحلويات' },
    icon: '🥐',
    accent: '#fcd34d',
    accent2: '#fb923c',
    modules: CORE_MODULES,
    metrics: ['revenue', 'salesCount', 'grossProfit', 'lowStock', 'topProducts', 'recentSales'],
    term: 'items',
    productFields: [
      { key: 'weight', labelKey: 'weight', type: 'number', suffix: 'g' },
      { key: 'batch', labelKey: 'batch', type: 'text' },
      { key: 'expiry', labelKey: 'expiry', type: 'text' },
    ],
    payments: ['cash', 'card', 'wallet', 'credit'],
    delivery: true,
    weightBased: true,
    barcode: false,
    starter: [
      ['Sourdough loaf', 'نان خمیرمایه', 'نانی ترشی', 'خبز عجين', 2.4, 'piece'],
      ['Chocolate cake slice', 'برش کیک شکلاتی', 'پارچەی کێکی شۆکۆلێت', 'قطعة كيك شوكولاتة', 3.2, 'slice'],
      ['Croissant', 'کرواسان', 'کرواسان', 'كرواسون', 1.4, 'piece'],
    ],
  }),
  tpl({
    key: 'butcher',
    name: 'Butcher & Meat Products',
    names: { en: 'Butcher & Meat Products', fa: 'قصابی و فرآورده‌های گوشتی', ckb: 'قەساب و بەرهەمی گۆشت', ar: 'جزارة ومنتجات لحوم' },
    icon: '🥩',
    accent: '#ef4444',
    accent2: '#f97316',
    modules: CORE_MODULES,
    metrics: ['revenue', 'salesCount', 'grossProfit', 'lowStock', 'topProducts', 'recentSales'],
    term: 'items',
    productFields: [
      { key: 'batch', labelKey: 'batch', type: 'text' },
      { key: 'weight', labelKey: 'weight', type: 'number', suffix: 'g' },
      { key: 'condition', labelKey: 'condition', type: 'select', options: ['fresh', 'frozen', 'chilled'] },
    ],
    payments: ['cash', 'card', 'wallet'],
    delivery: true,
    weightBased: true,
    barcode: false,
    starter: [
      ['Lamb (per kg)', 'گوشت گوسفند (کیلویی)', 'گۆشتی بەرە (کیلۆ)', 'لحم غنم (كغم)', 12, 'kg'],
      ['Beef mince (per kg)', 'گوشت چرخ‌کرده (کیلویی)', 'گۆشتی هاکڕاو (کیلۆ)', 'لحم مفروم (كغم)', 9.5, 'kg'],
      ['Chicken breast (per kg)', 'سینه مرغ (کیلویی)', 'سنگی مریشک (کیلۆ)', 'صدور دجاج (كغم)', 6, 'kg'],
    ],
  }),
  tpl({
    key: 'florist',
    name: 'Florist & Gift Shop',
    names: { en: 'Florist & Gift Shop', fa: 'گل‌فروشی و هدایا', ckb: 'گوڵفرۆشی و دیاری', ar: 'محل ورد وهدايا' },
    icon: '💐',
    accent: '#f472b6',
    accent2: '#34d399',
    modules: CORE_MODULES,
    metrics: ['revenue', 'salesCount', 'grossProfit', 'topProducts', 'paymentMix', 'recentSales'],
    term: 'products',
    productFields: [
      { key: 'material', labelKey: 'material', type: 'text' },
      { key: 'color', labelKey: 'color', type: 'text' },
      { key: 'expiry', labelKey: 'expiry', type: 'text' },
    ],
    payments: ['cash', 'card', 'transfer', 'wallet'],
    delivery: true,
    weightBased: false,
    barcode: false,
    starter: [
      ['Rose bouquet (12)', 'دسته گل رز (۱۲ شاخه)', 'گوڵدەستی گوڵ (١٢)', 'باقة ورد (١٢)', 28, 'bouquet'],
      ['Gift box', 'جعبه هدیه', 'سندوقی دیاری', 'صندوق هدية', 6, 'piece'],
      ['Orchid pot', 'گلدان ارکیده', 'گوڵدانی ئۆرکید', 'أصيص أوركيد', 22, 'piece'],
    ],
  }),
  tpl({
    key: 'furniture',
    name: 'Furniture, Carpets & Home Decor',
    names: { en: 'Furniture, Carpets & Home Decor', fa: 'مبلمان، فرش و دکوراسیون', ckb: 'کەلوپەلی ناوماڵ و فەرش', ar: 'أثاث وسجاد وديكور' },
    icon: '🛋️',
    accent: '#d97706',
    accent2: '#a16207',
    modules: CORE_MODULES,
    metrics: ['revenue', 'salesCount', 'grossProfit', 'lowStock', 'topProducts', 'recentSales'],
    term: 'items',
    productFields: [
      { key: 'material', labelKey: 'material', type: 'text' },
      { key: 'dimensions', labelKey: 'dimensions', type: 'text' },
      { key: 'color', labelKey: 'color', type: 'text' },
    ],
    payments: ['cash', 'card', 'transfer', 'installment', 'credit'],
    delivery: true,
    weightBased: false,
    barcode: true,
    starter: [
      ['Three-seat sofa', 'مبل سه نفره', 'قەنەفەی سێ کەسی', 'أريكة ثلاثية', 480, 'piece'],
      ['Machine-woven carpet 6m²', 'فرش ماشینی ۶ متری', 'فەرشی مەکینەیی ٦ مەتر', 'سجاد ميكانيكي ٦ م٢', 190, 'piece'],
      ['Dining table', 'میز غذاخوری', 'مێزی نانخواردن', 'طاولة طعام', 240, 'piece'],
    ],
  }),
  tpl({
    key: 'salon',
    name: 'Beauty Salon & Barbershop',
    names: { en: 'Beauty Salon & Barbershop', fa: 'سالن زیبایی و آرایشگاه', ckb: 'سالۆنی جوانکاری و سەرتاشخانە', ar: 'صالون تجميل وحلاقة' },
    icon: '💅',
    accent: '#e879f9',
    accent2: '#c084fc',
    modules: SERVICE_MODULES,
    metrics: ['revenue', 'salesCount', 'topProducts', 'paymentMix', 'recentSales'],
    term: 'services',
    productFields: [
      { key: 'duration', labelKey: 'duration', type: 'number' },
    ],
    payments: ['cash', 'card', 'wallet'],
    delivery: false,
    weightBased: false,
    barcode: false,
    starter: [
      ['Haircut', 'کوتاهی مو', 'قژی سەر', 'قص شعر', 8, 'service'],
      ['Beard trim', 'اصلاح ریش', 'ڕیشتاش', 'تشذيب لحية', 4, 'service'],
      ['Facial treatment', 'پاکسازی صورت', 'چارەسەری دەموچاو', 'تنظيف بشرة', 15, 'service'],
    ],
  }),
  tpl({
    key: 'garage',
    name: 'Automotive Service & Repair',
    names: { en: 'Automotive Service & Repair', fa: 'تعمیرگاه خودرو', ckb: 'ڕاپەراندنی ئۆتۆمبێل', ar: 'خدمة وإصلاح سيارات' },
    icon: '🔩',
    accent: '#64748b',
    accent2: '#0ea5e9',
    modules: CORE_MODULES,
    metrics: ['revenue', 'salesCount', 'grossProfit', 'lowStock', 'topProducts', 'recentSales'],
    term: 'services',
    productFields: [
      { key: 'duration', labelKey: 'duration', type: 'number' },
      { key: 'compatibility', labelKey: 'compatibility', type: 'text' },
      { key: 'mileage', labelKey: 'mileage', type: 'number' },
    ],
    payments: ['cash', 'card', 'transfer', 'credit'],
    delivery: false,
    weightBased: false,
    barcode: false,
    starter: [
      ['Oil change service', 'سرویس تعویض روغن', 'خزمەتگوزاری گۆڕینی زەیت', 'خدمة تغيير زيت', 18, 'service'],
      ['Wheel alignment', 'تنظیم فرمان', 'ڕێکخستنی چەرخ', 'ضبط زوايا', 12, 'service'],
      ['Brake inspection', 'بازرسی ترمز', 'پشکنینی برێک', 'فحص فرامل', 9, 'service'],
    ],
  }),
  tpl({
    key: 'printing',
    name: 'Printing & Advertising',
    names: { en: 'Printing & Advertising', fa: 'چاپ و تبلیغات', ckb: 'چاپ و ڕیکلام', ar: 'طباعة وإعلان' },
    icon: '🖨️',
    accent: '#22d3ee',
    accent2: '#3b82f6',
    modules: CORE_MODULES,
    metrics: ['revenue', 'salesCount', 'grossProfit', 'topProducts', 'recentSales'],
    term: 'services',
    productFields: [
      { key: 'dimensions', labelKey: 'dimensions', type: 'text' },
      { key: 'material', labelKey: 'material', type: 'text' },
      { key: 'finish', labelKey: 'finish', type: 'select', options: ['matte', 'glossy', 'lamination', 'uv'] },
    ],
    payments: ['cash', 'card', 'transfer', 'credit'],
    delivery: true,
    weightBased: false,
    barcode: false,
    starter: [
      ['Business cards (500)', 'کارت ویزیت (۵۰۰)', 'کارتی ناسنامە (٥٠٠)', 'بطاقات عمل (٥٠٠)', 25, 'batch'],
      ['A3 poster', 'پوستر A3', 'پۆستەری A3', 'ملصق A3', 6, 'piece'],
      ['Vinyl banner (per m²)', 'بنر وینیل (متری)', 'بانەری ڤاینڵ (مەتر)', 'بانر فينيل (م٢)', 11, 'm²'],
    ],
  }),
  tpl({
    key: 'laundry',
    name: 'Laundry & Dry Cleaning',
    names: { en: 'Laundry & Dry Cleaning', fa: 'خشکشویی و لباسشویی', ckb: 'جلشۆرگە و وشککردنەوە', ar: 'مغسلة وتنظيف جاف' },
    icon: '🧺',
    accent: '#38bdf8',
    accent2: '#a78bfa',
    modules: SERVICE_MODULES,
    metrics: ['revenue', 'salesCount', 'topProducts', 'paymentMix', 'recentSales'],
    term: 'services',
    productFields: [
      { key: 'duration', labelKey: 'duration', type: 'number' },
    ],
    payments: ['cash', 'card', 'wallet', 'credit'],
    delivery: true,
    weightBased: false,
    barcode: false,
    starter: [
      ['Shirt wash & press', 'شستشو و اتوی پیراهن', 'شوشتن و وەتەکردنی کراس', 'غسيل وكي قميص', 2.5, 'piece'],
      ['Suit dry clean', 'خشکشویی کت و شلوار', 'وشکشوشتنی بەرگ و پانتۆڵ', 'تنظيف جاف للبدلة', 9, 'piece'],
      ['Blanket wash', 'شستشوی پتو', 'شوشتنی بەتانی', 'غسيل بطانية', 6, 'piece'],
    ],
  }),
  tpl({
    key: 'repair',
    name: 'Computer & Mobile Repair',
    names: { en: 'Computer & Mobile Repair', fa: 'تعمیرات کامپیوتر و موبایل', ckb: 'چاککردنەوەی کۆمپیوتەر و مۆبایل', ar: 'إصلاح حاسوب وهاتف' },
    icon: '🛠️',
    accent: '#818cf8',
    accent2: '#22d3ee',
    modules: CORE_MODULES,
    metrics: ['revenue', 'salesCount', 'grossProfit', 'lowStock', 'topProducts', 'recentSales'],
    term: 'services',
    productFields: [
      { key: 'deviceType', labelKey: 'deviceType', type: 'text' },
      { key: 'imei', labelKey: 'imei', type: 'text' },
      { key: 'warranty', labelKey: 'warranty', type: 'number' },
    ],
    payments: ['cash', 'card', 'transfer', 'credit'],
    delivery: false,
    weightBased: false,
    barcode: false,
    starter: [
      ['Screen replacement', 'تعویض صفحه‌نمایش', 'گۆڕینی شاشە', 'تغيير الشاشة', 45, 'service'],
      ['Battery replacement', 'تعویض باتری', 'گۆڕینی باتری', 'تغيير البطارية', 22, 'service'],
      ['Laptop diagnostics', 'عیب‌یابی لپ‌تاپ', 'دۆزینەوەی کێشەی لاپتۆپ', 'تشخيص لابتوب', 12, 'service'],
    ],
  }),
];

export const INDUSTRY_KEYS = INDUSTRIES.map((i) => i.key);

export function getIndustry(key: string | null | undefined): IndustryTemplate {
  return INDUSTRIES.find((i) => i.key === key) ?? INDUSTRIES[0];
}

export function industryName(key: string, locale: Locale): string {
  return getIndustry(key).names[locale] ?? getIndustry(key).name;
}

import type { FinanceInvoiceLocale } from '@nessie/schemas/finance-invoice-appearance'

export type InvoiceLocaleWords = {
  invoice: string
  credit_note: string
  issuer: string
  billTo: string
  payer: string
  location: string
  contact: string
  issueDate: string
  supplyDate: string
  taxPointDate: string
  dueDate: string
  lines: string
  description: string
  net: string
  gross: string
  quantity: string
  unit: string
  discount: string
  correctionEvent: string
  originalQuantity: string
  creditGross: string
  basis: string
  inclusive: string
  exclusive: string
  none: string
  taxes: string
  line: string
  component: string
  rate: string
  tax: string
  totals: string
  terms: string
  original: string
  reason: string
  originalNet: string
  creditNet: string
  originalTax: string
  creditTax: string
  policy: string
  catalogue: string
  rules: string
  statements: string
  version: string
  originalTotal: string
  originalLine: string
  creditLine: string
  paymentDetails: string
  accountHolder: string
  bankName: string
  iban: string
  bic: string
  sortCode: string
  accountNumber: string
  reference: string
  sampleWatermark: string
}

const EN_GB: InvoiceLocaleWords = {
  invoice: 'Invoice', credit_note: 'Credit note', issuer: 'Issuer', billTo: 'Bill to',
  payer: 'Payer', location: 'Service location', contact: 'Delivery contact', issueDate: 'Issue date',
  supplyDate: 'Supply date', taxPointDate: 'Tax point', dueDate: 'Due date', lines: 'Lines',
  description: 'Description', net: 'Net', gross: 'Total', quantity: 'Quantity', unit: 'Unit price',
  discount: 'Discount', correctionEvent: 'Correction event date', originalQuantity: 'Original quantity',
  creditGross: 'Total reduction', basis: 'Tax basis', inclusive: 'Inclusive', exclusive: 'Exclusive',
  none: 'No tax', taxes: 'Tax components', line: 'Line', component: 'Component', rate: 'Rate', tax: 'Tax',
  totals: 'Totals', terms: 'Terms', original: 'Original invoice', reason: 'Correction reason',
  originalNet: 'Original net', creditNet: 'Credited net', originalTax: 'Original tax', creditTax: 'Credited tax',
  policy: 'Accepted calculation policy', catalogue: 'Currency catalogue', rules: 'Issuer ruleset',
  statements: 'Accepted document statements', version: 'Document version', originalTotal: 'Original total',
  originalLine: 'Original line', creditLine: 'Credit line', paymentDetails: 'Payment details',
  accountHolder: 'Account holder', bankName: 'Bank', iban: 'IBAN', bic: 'BIC / SWIFT',
  sortCode: 'Sort code', accountNumber: 'Account number', reference: 'Payment reference',
  sampleWatermark: 'PREVIEW — SAMPLE INVOICE',
}

const CS_CZ: InvoiceLocaleWords = {
  invoice: 'Faktura', credit_note: 'Dobropis', issuer: 'Dodavatel', billTo: 'Odběratel',
  payer: 'Plátce', location: 'Místo plnění', contact: 'Kontakt pro doručení', issueDate: 'Datum vystavení',
  supplyDate: 'Datum plnění', taxPointDate: 'Datum daňového plnění', dueDate: 'Datum splatnosti', lines: 'Položky',
  description: 'Popis', net: 'Základ', gross: 'Celkem', quantity: 'Množství', unit: 'Jednotková cena',
  discount: 'Sleva', correctionEvent: 'Datum rozhodné skutečnosti pro opravu', originalQuantity: 'Původní množství',
  creditGross: 'Celkové snížení', basis: 'Režim daně', inclusive: 'Včetně daně', exclusive: 'Bez daně',
  none: 'Daň se neuplatňuje', taxes: 'Složky daně', line: 'Položka', component: 'Složka', rate: 'Sazba', tax: 'Daň',
  totals: 'Součty', terms: 'Podmínky', original: 'Původní faktura', reason: 'Důvod opravy',
  originalNet: 'Původní základ', creditNet: 'Snížení základu', originalTax: 'Původní daň', creditTax: 'Snížení daně',
  policy: 'Přijatá pravidla výpočtu', catalogue: 'Katalog měn', rules: 'Pravidla dodavatele',
  statements: 'Přijatá sdělení dokladu', version: 'Verze dokladu', originalTotal: 'Původní celkem',
  originalLine: 'Původní položka', creditLine: 'Položka dobropisu', paymentDetails: 'Platební údaje',
  accountHolder: 'Majitel účtu', bankName: 'Banka', iban: 'IBAN', bic: 'BIC / SWIFT',
  sortCode: 'Kód banky', accountNumber: 'Číslo účtu', reference: 'Variabilní symbol',
  sampleWatermark: 'NÁHLED — VZOROVÁ FAKTURA',
}

const DE: InvoiceLocaleWords = {
  ...EN_GB,
  invoice: 'Rechnung', credit_note: 'Rechnungskorrektur', issuer: 'Rechnungssteller', billTo: 'Rechnungsempfänger',
  payer: 'Zahler', location: 'Leistungsort', contact: 'Ansprechpartner', issueDate: 'Rechnungsdatum',
  supplyDate: 'Leistungsdatum', taxPointDate: 'Steuerzeitpunkt', dueDate: 'Fälligkeitsdatum', lines: 'Positionen',
  description: 'Beschreibung', net: 'Netto', gross: 'Gesamtbetrag', quantity: 'Menge', unit: 'Einzelpreis',
  discount: 'Rabatt', taxes: 'Umsatzsteuer', line: 'Pos.', rate: 'Steuersatz', tax: 'USt.',
  totals: 'Summen', terms: 'Zahlungsbedingungen', original: 'Ursprüngliche Rechnung', reason: 'Korrekturgrund',
  paymentDetails: 'Bankverbindung', accountHolder: 'Kontoinhaber', bankName: 'Bank',
  accountNumber: 'Kontonummer', reference: 'Verwendungszweck', sampleWatermark: 'VORSCHAU — MUSTERRECHNUNG',
}

const FR: InvoiceLocaleWords = {
  ...EN_GB,
  invoice: 'Facture', credit_note: 'Facture d’avoir', issuer: 'Émetteur', billTo: 'Facturé à',
  payer: 'Payeur', location: 'Lieu de prestation', contact: 'Contact', issueDate: 'Date d’émission',
  supplyDate: 'Date de prestation', taxPointDate: 'Date d’exigibilité', dueDate: 'Date d’échéance', lines: 'Lignes',
  description: 'Désignation', net: 'Total HT', gross: 'Total TTC', quantity: 'Quantité', unit: 'Prix unitaire',
  discount: 'Remise', taxes: 'TVA', line: 'Ligne', rate: 'Taux', tax: 'TVA',
  totals: 'Totaux', terms: 'Conditions de paiement', original: 'Facture d’origine', reason: 'Motif de l’avoir',
  paymentDetails: 'Coordonnées bancaires', accountHolder: 'Titulaire du compte', bankName: 'Banque',
  reference: 'Référence de paiement', sampleWatermark: 'APERÇU — FACTURE SPÉCIMEN',
}

const NL: InvoiceLocaleWords = {
  ...EN_GB,
  invoice: 'Factuur', credit_note: 'Creditfactuur', issuer: 'Leverancier', billTo: 'Factuuradres',
  issueDate: 'Factuurdatum', supplyDate: 'Leveringsdatum', dueDate: 'Vervaldatum', lines: 'Regels',
  description: 'Omschrijving', net: 'Subtotaal excl. btw', gross: 'Totaal incl. btw', quantity: 'Aantal',
  unit: 'Eenheidsprijs', discount: 'Korting', taxes: 'Btw-specificatie', rate: 'Tarief', tax: 'Btw',
  totals: 'Totalen', terms: 'Betalingsvoorwaarden', paymentDetails: 'Betaalgegevens',
  accountHolder: 'Rekeninghouder', bankName: 'Bank', reference: 'Betalingskenmerk',
  sampleWatermark: 'VOORBEELD — PROEFFACTUUR',
}

const ES: InvoiceLocaleWords = {
  ...EN_GB,
  invoice: 'Factura', credit_note: 'Factura rectificativa', issuer: 'Emisor', billTo: 'Cliente',
  issueDate: 'Fecha de emisión', supplyDate: 'Fecha de operación', dueDate: 'Fecha de vencimiento', lines: 'Conceptos',
  description: 'Descripción', net: 'Base imponible', gross: 'Total', quantity: 'Cantidad', unit: 'Precio unitario',
  discount: 'Descuento', taxes: 'Desglose de IVA', rate: 'Tipo', tax: 'IVA',
  totals: 'Totales', terms: 'Condiciones de pago', paymentDetails: 'Datos de pago',
  accountHolder: 'Titular', bankName: 'Banco', reference: 'Referencia de pago',
  sampleWatermark: 'VISTA PREVIA — FACTURA DE MUESTRA',
}

const IT: InvoiceLocaleWords = {
  ...EN_GB,
  invoice: 'Fattura', credit_note: 'Nota di credito', issuer: 'Emittente', billTo: 'Destinatario',
  issueDate: 'Data emissione', supplyDate: 'Data operazione', dueDate: 'Data scadenza', lines: 'Voci',
  description: 'Descrizione', net: 'Imponibile', gross: 'Totale', quantity: 'Quantità', unit: 'Prezzo unitario',
  discount: 'Sconto', taxes: 'Riepilogo IVA', rate: 'Aliquota', tax: 'IVA',
  totals: 'Totali', terms: 'Condizioni di pagamento', paymentDetails: 'Coordinate di pagamento',
  accountHolder: 'Intestatario', bankName: 'Banca', reference: 'Causale',
  sampleWatermark: 'ANTEPRIMA — FATTURA DI ESEMPIO',
}

const PT: InvoiceLocaleWords = {
  ...EN_GB,
  invoice: 'Fatura', credit_note: 'Nota de crédito', issuer: 'Emitente', billTo: 'Cliente',
  issueDate: 'Data de emissão', supplyDate: 'Data de prestação', dueDate: 'Data de vencimento', lines: 'Artigos',
  description: 'Descrição', net: 'Base tributável', gross: 'Total', quantity: 'Quantidade', unit: 'Preço unitário',
  discount: 'Desconto', taxes: 'Resumo de IVA', rate: 'Taxa', tax: 'IVA',
  totals: 'Totais', terms: 'Condições de pagamento', paymentDetails: 'Dados de pagamento',
  accountHolder: 'Titular', bankName: 'Banco', reference: 'Referência',
  sampleWatermark: 'PRÉ-VISUALIZAÇÃO — FATURA EXEMPLO',
}

const PL: InvoiceLocaleWords = {
  ...EN_GB,
  invoice: 'Faktura', credit_note: 'Faktura korygująca', issuer: 'Sprzedawca', billTo: 'Nabywca',
  issueDate: 'Data wystawienia', supplyDate: 'Data sprzedaży', dueDate: 'Termin płatności', lines: 'Pozycje',
  description: 'Opis', net: 'Netto', gross: 'Brutto', quantity: 'Ilość', unit: 'Cena jedn.',
  discount: 'Rabat', taxes: 'Stawki VAT', rate: 'Stawka', tax: 'VAT',
  totals: 'Podsumowanie', terms: 'Warunki płatności', paymentDetails: 'Dane do płatności',
  accountHolder: 'Właściciel rachunku', bankName: 'Bank', reference: 'Tytuł przelewu',
  sampleWatermark: 'PODGLĄD — PRZYKŁADOWA FAKTURA',
}

const SK: InvoiceLocaleWords = {
  ...CS_CZ,
  invoice: 'Faktúra', credit_note: 'Dobropis', issuer: 'Dodávateľ', billTo: 'Odberateľ',
  issueDate: 'Dátum vystavenia', supplyDate: 'Dátum dodania', taxPointDate: 'Dátum daňovej povinnosti',
  dueDate: 'Dátum splatnosti', lines: 'Položky', description: 'Popis', net: 'Základ dane', gross: 'Spolu',
  quantity: 'Množstvo', unit: 'Jednotková cena', discount: 'Zľava', tax: 'DPH', taxes: 'Rozpis DPH',
  totals: 'Súhrn', terms: 'Platobné podmienky', paymentDetails: 'Platobné údaje',
  accountNumber: 'Číslo účtu', reference: 'Variabilný symbol', sampleWatermark: 'NÁHĽAD — VZOROVÁ FAKTÚRA',
}

const HU: InvoiceLocaleWords = {
  ...EN_GB,
  invoice: 'Számla', credit_note: 'Helyesbítő számla', issuer: 'Kibocsátó', billTo: 'Vevő',
  issueDate: 'Kiállítás kelte', supplyDate: 'Teljesítés dátuma', dueDate: 'Fizetési határidő', lines: 'Tételek',
  description: 'Megnevezés', net: 'Nettó', gross: 'Bruttó', quantity: 'Mennyiség', unit: 'Egységár',
  discount: 'Kedvezmény', taxes: 'ÁFA összesítő', rate: 'ÁFA kulcs', tax: 'ÁFA',
  totals: 'Összesen', terms: 'Fizetési feltételek', paymentDetails: 'Fizetési adatok',
  accountHolder: 'Számlatulajdonos', bankName: 'Bank', reference: 'Közlemény',
  sampleWatermark: 'ELŐNÉZET — MINTA SZÁMLA',
}

const RO: InvoiceLocaleWords = {
  ...EN_GB,
  invoice: 'Factură', credit_note: 'Factură de stornare', issuer: 'Furnizor', billTo: 'Client',
  issueDate: 'Data emiterii', supplyDate: 'Data livrării', dueDate: 'Data scadenței', lines: 'Articole',
  description: 'Descriere', net: 'Valoare fără TVA', gross: 'Total de plată', quantity: 'Cantitate',
  unit: 'Preț unitar', discount: 'Reducere', taxes: 'Detaliere TVA', rate: 'Cotă TVA', tax: 'TVA',
  totals: 'Totaluri', terms: 'Condiții de plată', paymentDetails: 'Detalii de plată',
  accountHolder: 'Titular cont', bankName: 'Bancă', reference: 'Referință plată',
  sampleWatermark: 'PREVIZUALIZARE — FACTURĂ MODEL',
}

const BG: InvoiceLocaleWords = {
  ...EN_GB,
  invoice: 'Фактура', credit_note: 'Кредитно известие', issuer: 'Доставчик', billTo: 'Получател',
  issueDate: 'Дата на издаване', supplyDate: 'Дата на данъчно събитие', dueDate: 'Срок за плащане',
  lines: 'Артикули', description: 'Описание', net: 'Данъчна основа', gross: 'Обща сума',
  quantity: 'Количество', unit: 'Ед. цена', discount: 'Отстъпка', taxes: 'ДДС разбивка',
  rate: 'Ставка', tax: 'ДДС', totals: 'Общо', terms: 'Условия за плащане',
  paymentDetails: 'Банкови реквизити', accountHolder: 'Титуляр', bankName: 'Банка',
  reference: 'Основание за плащане', sampleWatermark: 'ПРЕГЛЕД — ПРИМЕРНА ФАКТУРА',
}

const EL: InvoiceLocaleWords = {
  ...EN_GB,
  invoice: 'Τιμολόγιο', credit_note: 'Πιστωτικό τιμολόγιο', issuer: 'Εκδότης', billTo: 'Πελάτης',
  issueDate: 'Ημερομηνία έκδοσης', supplyDate: 'Ημερομηνία παροχής', dueDate: 'Ημερομηνία λήξης',
  lines: 'Είδη / Υπηρεσίες', description: 'Περιγραφή', net: 'Καθαρή αξία', gross: 'Σύνολο',
  quantity: 'Ποσότητα', unit: 'Τιμή μονάδας', discount: 'Έκπτωση', taxes: 'Ανάλυση ΦΠΑ',
  rate: 'Συντελεστής', tax: 'ΦΠΑ', totals: 'Σύνολα', terms: 'Όροι πληρωμής',
  paymentDetails: 'Στοιχεία πληρωμής', accountHolder: 'Δικαιούχος', bankName: 'Τράπεζα',
  reference: 'Αιτιολογία', sampleWatermark: 'ΠΡΟΕΠΙΣΚΟΠΗΣΗ — ΔΕΙΓΜΑ ΤΙΜΟΛΟΓΙΟΥ',
}

const HR: InvoiceLocaleWords = {
  ...EN_GB,
  invoice: 'Račun', credit_note: 'Odobrenje', issuer: 'Izdavatelj', billTo: 'Kupac',
  issueDate: 'Datum izdavanja', supplyDate: 'Datum isporuke', dueDate: 'Datum dospijeća', lines: 'Stavke',
  description: 'Opis', net: 'Osnovica', gross: 'Ukupno', quantity: 'Količina', unit: 'Jed. cijena',
  discount: 'Popust', taxes: 'PDV pregled', rate: 'Stopa', tax: 'PDV',
  totals: 'Ukupno', terms: 'Uvjeti plaćanja', paymentDetails: 'Podaci za plaćanje',
  accountHolder: 'Primatelj', bankName: 'Banka', reference: 'Poziv na broj',
  sampleWatermark: 'PREGLED — PRIMJER RAČUNA',
}

const SL: InvoiceLocaleWords = {
  ...EN_GB,
  invoice: 'Račun', credit_note: 'Dobropis', issuer: 'Izdajatelj', billTo: 'Kupec',
  issueDate: 'Datum izdaje', supplyDate: 'Datum opravljene storitve', dueDate: 'Rok plačila', lines: 'Postavke',
  description: 'Opis', net: 'Osnova za DDV', gross: 'Za plačilo', quantity: 'Količina', unit: 'Cena/enoto',
  discount: 'Popust', taxes: 'Pregled DDV', rate: 'Stopnja', tax: 'DDV',
  totals: 'Skupaj', terms: 'Plačilni pogoji', paymentDetails: 'Podatki za plačilo',
  accountHolder: 'Imetnik računa', bankName: 'Banka', reference: 'Sklic',
  sampleWatermark: 'PREDOGLED — VZORČNI RAČUN',
}

const DA: InvoiceLocaleWords = {
  ...EN_GB,
  invoice: 'Faktura', credit_note: 'Kreditnota', issuer: 'Afsender', billTo: 'Kunde',
  issueDate: 'Fakturadato', supplyDate: 'Leveringsdato', dueDate: 'Forfaldsdato', lines: 'Linjer',
  description: 'Beskrivelse', net: 'Subtotal ekskl. moms', gross: 'Total inkl. moms', quantity: 'Antal',
  unit: 'Enhedspris', discount: 'Rabat', taxes: 'Momsspecifikation', rate: 'Sats', tax: 'Moms',
  totals: 'Totaler', terms: 'Betalingsbetingelser', paymentDetails: 'Betalingsoplysninger',
  accountHolder: 'Kontohaver', bankName: 'Bank', reference: 'Betalingsreference',
  sampleWatermark: 'FORHÅNDSVISNING — EKSEMPELFAKTURA',
}

const SV: InvoiceLocaleWords = {
  ...EN_GB,
  invoice: 'Faktura', credit_note: 'Kreditfaktura', issuer: 'Säljare', billTo: 'Köpare',
  issueDate: 'Fakturadatum', supplyDate: 'Leveransdatum', dueDate: 'Förfallodatum', lines: 'Rader',
  description: 'Beskrivning', net: 'Netto exkl. moms', gross: 'Att betala', quantity: 'Antal',
  unit: 'Á-pris', discount: 'Rabatt', taxes: 'Momsspecifikation', rate: 'Momssats', tax: 'Moms',
  totals: 'Summering', terms: 'Betalningsvillkor', paymentDetails: 'Betalningsuppgifter',
  accountHolder: 'Kontoinnehavare', bankName: 'Bank', reference: 'Betalningsreferens',
  sampleWatermark: 'FÖRHANDSVISNING — EXEMPELFAKTURA',
}

const FI: InvoiceLocaleWords = {
  ...EN_GB,
  invoice: 'Lasku', credit_note: 'Hyvityslasku', issuer: 'Myyjä', billTo: 'Ostaja',
  issueDate: 'Laskun päiväys', supplyDate: 'Toimituspäivä', dueDate: 'Eräpäivä', lines: 'Rivit',
  description: 'Kuvaus', net: 'Veroton summa', gross: 'Yhteensä', quantity: 'Määrä', unit: 'Yksikköhinta',
  discount: 'Alennus', taxes: 'ALV-erittely', rate: 'ALV %', tax: 'ALV',
  totals: 'Yhteenveto', terms: 'Maksuehdot', paymentDetails: 'Maksutiedot',
  accountHolder: 'Saaja', bankName: 'Pankki', reference: 'Viitenumero',
  sampleWatermark: 'ESIKATSELU — ESIMERKKILASKU',
}

const ET: InvoiceLocaleWords = {
  ...EN_GB,
  invoice: 'Arve', credit_note: 'Kreeditarve', issuer: 'Müüja', billTo: 'Ostja',
  issueDate: 'Arve kuupäev', supplyDate: 'Tarne kuupäev', dueDate: 'Maksetähtaeg', lines: 'Read',
  description: 'Kirjeldus', net: 'Summa km-ta', gross: 'Kokku tasuda', quantity: 'Kogus', unit: 'Ühiku hind',
  discount: 'Allahindlus', taxes: 'Käibemaks', rate: 'Määr', tax: 'KM',
  totals: 'Kokku', terms: 'Maksetingimused', paymentDetails: 'Makseandmed',
  accountHolder: 'Saaja', bankName: 'Pank', reference: 'Viitenumber',
  sampleWatermark: 'EELVAADE — NÄIDISARVE',
}

const LV: InvoiceLocaleWords = {
  ...EN_GB,
  invoice: 'Rēķins', credit_note: 'Kredītrēķins', issuer: 'Piegādātājs', billTo: 'Saņēmējs',
  issueDate: 'Rēķina datums', supplyDate: 'Piegādes datums', dueDate: 'Apmaksas termiņš', lines: 'Pozīcijas',
  description: 'Apraksts', net: 'Summa bez PVN', gross: 'Kopā apmaksai', quantity: 'Daudzums',
  unit: 'Cena', discount: 'Atlaide', taxes: 'PVN sadalījums', rate: 'Likme', tax: 'PVN',
  totals: 'Kopsumma', terms: 'Apmaksas noteikumi', paymentDetails: 'Maksājuma rekvizīti',
  accountHolder: 'Saņēmējs', bankName: 'Banka', reference: 'Maksājuma mērķis',
  sampleWatermark: 'PRIEKŠSKATĪJUMS — PARAUGA RĒĶINS',
}

const LT: InvoiceLocaleWords = {
  ...EN_GB,
  invoice: 'PVM sąskaita faktūra', credit_note: 'Kreditinė sąskaita faktūra', issuer: 'Pardavėjas', billTo: 'Pirkėjas',
  issueDate: 'Išrašymo data', supplyDate: 'Tiekimo data', dueDate: 'Apmokėjimo terminas', lines: 'Prekės / Paslaugos',
  description: 'Pavadinimas', net: 'Suma be PVM', gross: 'Iš viso mokėti', quantity: 'Kiekis',
  unit: 'Vnt. kaina', discount: 'Nuolaida', taxes: 'PVM suvestinė', rate: 'Tarifas', tax: 'PVM',
  totals: 'Iš viso', terms: 'Mokėjimo sąlygos', paymentDetails: 'Mokėjimo rekvizitai',
  accountHolder: 'Gavėjas', bankName: 'Bankas', reference: 'Mokėjimo paskirtis',
  sampleWatermark: 'PERŽIŪRA — PAVYZDINĖ SĄSKAITA',
}

const MT: InvoiceLocaleWords = {
  ...EN_GB,
  invoice: 'Fattura', credit_note: 'Nota ta’ kreditu', issuer: 'Fornitur', billTo: 'Klijent',
  issueDate: 'Data tal-ħruġ', dueDate: 'Data tal-ħlas', description: 'Deskrizzjoni',
  gross: 'Total', tax: 'VAT', totals: 'Totali', paymentDetails: 'Dettalji tal-ħlas',
  sampleWatermark: 'PREVIŻJONI — FATTURA KAMPJUN',
}

export const INVOICE_LOCALE_WORDS: Readonly<Record<FinanceInvoiceLocale, InvoiceLocaleWords>> = Object.freeze({
  'en-GB': EN_GB, 'en-IE': EN_GB, 'en-MT': EN_GB, 'en-CY': EN_GB,
  'cs-CZ': CS_CZ, 'sk-SK': SK,
  'de-DE': DE, 'de-AT': DE,
  'fr-FR': FR, 'fr-BE': FR, 'fr-LU': FR,
  'nl-NL': NL, 'nl-BE': NL,
  'es-ES': ES, 'it-IT': IT, 'pt-PT': PT, 'pl-PL': PL,
  'hu-HU': HU, 'ro-RO': RO, 'bg-BG': BG,
  'el-GR': EL, 'el-CY': EL,
  'hr-HR': HR, 'sl-SI': SL,
  'da-DK': DA, 'sv-SE': SV, 'fi-FI': FI,
  'et-EE': ET, 'lv-LV': LV, 'lt-LT': LT, 'mt-MT': MT,
})

export function formatInvoiceLocaleDate(isoDate: string, locale: FinanceInvoiceLocale): string {
  const [year, month, day] = isoDate.split('-')
  if (locale === 'cs-CZ' || locale === 'sk-SK') return `${day}. ${month}. ${year}`
  if (locale === 'sv-SE' || locale === 'lt-LT') return `${year}-${month}-${day}`
  if (locale === 'hu-HU') return `${year}.${month}.${day}.`
  if (['de-DE', 'de-AT', 'pl-PL', 'fi-FI', 'da-DK', 'hr-HR', 'sl-SI', 'et-EE', 'lv-LV', 'bg-BG', 'ro-RO'].includes(locale)) {
    return `${day}.${month}.${year}`
  }
  return `${day}/${month}/${year}`
}

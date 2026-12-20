import type { FinanceInvoiceLocale } from '@nessie/schemas/finance-invoice-appearance'

export type PreviewLocaleWords = {
  readonly nativeName: string
  readonly invoice: string
  readonly billTo: string
  readonly issueDate: string
  readonly dueDate: string
  readonly description: string
  readonly qty: string
  readonly unit: string
  readonly discount: string
  readonly amount: string
  readonly line1: string
  readonly line2: string
  readonly net: string
  readonly vat: string
  readonly total: string
  readonly paymentDetails: string
  readonly iban: string
  readonly bic: string
  readonly sortCode: string
  readonly accountNumber: string
}

const EN: Omit<PreviewLocaleWords, 'nativeName'> = {
  invoice: 'Invoice', billTo: 'Bill to', issueDate: 'Issue date', dueDate: 'Due date',
  description: 'Description', qty: 'Qty', unit: 'Unit', discount: 'Discount', amount: 'Amount',
  line1: 'Advisory services', line2: 'Onboarding review',
  net: 'Net', vat: 'VAT', total: 'Total', paymentDetails: 'Bank and payment details',
  iban: 'IBAN', bic: 'BIC / SWIFT', sortCode: 'Sort code', accountNumber: 'Account number',
}

const DE: Omit<PreviewLocaleWords, 'nativeName'> = {
  invoice: 'Rechnung', billTo: 'Rechnungsempfänger', issueDate: 'Rechnungsdatum', dueDate: 'Fälligkeitsdatum',
  description: 'Beschreibung', qty: 'Menge', unit: 'Einzelpreis', discount: 'Rabatt', amount: 'Betrag',
  line1: 'Beratungsleistungen', line2: 'Einführungsprüfung',
  net: 'Netto', vat: 'USt.', total: 'Gesamtbetrag', paymentDetails: 'Bankverbindung',
  iban: 'IBAN', bic: 'BIC / SWIFT', sortCode: 'BLZ', accountNumber: 'Kontonummer',
}

const FR: Omit<PreviewLocaleWords, 'nativeName'> = {
  invoice: 'Facture', billTo: 'Facturé à', issueDate: 'Date d’émission', dueDate: 'Date d’échéance',
  description: 'Désignation', qty: 'Qté', unit: 'Prix unit.', discount: 'Remise', amount: 'Montant',
  line1: 'Prestations de conseil', line2: 'Revue de mise en place',
  net: 'Total HT', vat: 'TVA', total: 'Total TTC', paymentDetails: 'Coordonnées bancaires',
  iban: 'IBAN', bic: 'BIC / SWIFT', sortCode: 'Code guichet', accountNumber: 'N° de compte',
}

const NL: Omit<PreviewLocaleWords, 'nativeName'> = {
  invoice: 'Factuur', billTo: 'Factuuradres', issueDate: 'Factuurdatum', dueDate: 'Vervaldatum',
  description: 'Omschrijving', qty: 'Aantal', unit: 'Stuksprijs', discount: 'Korting', amount: 'Bedrag',
  line1: 'Adviesdiensten', line2: 'Startbeoordeling',
  net: 'Subtotaal', vat: 'BTW', total: 'Totaal', paymentDetails: 'Betalingsgegevens',
  iban: 'IBAN', bic: 'BIC / SWIFT', sortCode: 'Bankcode', accountNumber: 'Rekeningnummer',
}

const EL: Omit<PreviewLocaleWords, 'nativeName'> = {
  invoice: 'Τιμολόγιο', billTo: 'Πελάτης', issueDate: 'Ημ/νία έκδοσης', dueDate: 'Ημ/νία λήξης',
  description: 'Περιγραφή', qty: 'Ποσ.', unit: 'Τιμή μον.', discount: 'Έκπτωση', amount: 'Ποσό',
  line1: 'Συμβουλευτικές υπηρεσίες', line2: 'Αρχική αξιολόγηση',
  net: 'Καθαρή αξία', vat: 'ΦΠΑ', total: 'Σύνολο', paymentDetails: 'Στοιχεία πληρωμής',
  iban: 'IBAN', bic: 'BIC / SWIFT', sortCode: 'Κωδ. τράπεζας', accountNumber: 'Αρ. λογαριασμού',
}

export const PREVIEW_LOCALE_WORDS: Record<FinanceInvoiceLocale, PreviewLocaleWords> = {
  'en-GB': { ...EN, nativeName: 'English (UK)' },
  'en-IE': { ...EN, nativeName: 'English (Ireland)' },
  'en-MT': { ...EN, nativeName: 'English (Malta)' },
  'en-CY': { ...EN, nativeName: 'English (Cyprus)' },
  'mt-MT': {
    nativeName: 'Malti',
    invoice: 'Fattura', billTo: 'Klijent', issueDate: 'Data tal-ħruġ', dueDate: 'Data ta’ skadenza',
    description: 'Deskrizzjoni', qty: 'Kwant.', unit: 'Prezz unit.', discount: 'Skont', amount: 'Ammont',
    line1: 'Servizzi ta’ konsulenza', line2: 'Reviżjoni inizjali',
    net: 'Nett', vat: 'VAT', total: 'Total', paymentDetails: 'Dettalji tal-ħlas',
    iban: 'IBAN', bic: 'BIC / SWIFT', sortCode: 'Kodiċi bankarju', accountNumber: 'Numru tal-kont',
  },
  'cs-CZ': {
    nativeName: 'Čeština',
    invoice: 'Faktura', billTo: 'Odběratel', issueDate: 'Datum vystavení', dueDate: 'Datum splatnosti',
    description: 'Popis', qty: 'Množ.', unit: 'Jedn. cena', discount: 'Sleva', amount: 'Celkem',
    line1: 'Poradenské služby', line2: 'Úvodní revize',
    net: 'Základ daně', vat: 'DPH', total: 'Celkem k úhradě', paymentDetails: 'Platební údaje',
    iban: 'IBAN', bic: 'BIC / SWIFT', sortCode: 'Kód banky', accountNumber: 'Číslo účtu',
  },
  'de-DE': { ...DE, nativeName: 'Deutsch (Deutschland)' },
  'de-AT': { ...DE, nativeName: 'Deutsch (Österreich)' },
  'fr-FR': { ...FR, nativeName: 'Français (France)' },
  'fr-BE': { ...FR, nativeName: 'Français (Belgique)' },
  'fr-LU': { ...FR, nativeName: 'Français (Luxembourg)' },
  'nl-NL': { ...NL, nativeName: 'Nederlands (Nederland)' },
  'nl-BE': { ...NL, nativeName: 'Nederlands (België)' },
  'es-ES': {
    nativeName: 'Español',
    invoice: 'Factura', billTo: 'Cliente', issueDate: 'Fecha de emisión', dueDate: 'Vencimiento',
    description: 'Concepto', qty: 'Cant.', unit: 'Precio unit.', discount: 'Dto.', amount: 'Importe',
    line1: 'Servicios de asesoría', line2: 'Revisión inicial',
    net: 'Base imponible', vat: 'IVA', total: 'Total', paymentDetails: 'Datos bancarios',
    iban: 'IBAN', bic: 'BIC / SWIFT', sortCode: 'Código banco', accountNumber: 'N.º de cuenta',
  },
  'it-IT': {
    nativeName: 'Italiano',
    invoice: 'Fattura', billTo: 'Destinatario', issueDate: 'Data emissione', dueDate: 'Scadenza',
    description: 'Descrizione', qty: 'Qtà', unit: 'Prezzo unit.', discount: 'Sconto', amount: 'Importo',
    line1: 'Servizi di consulenza', line2: 'Verifica iniziale',
    net: 'Imponibile', vat: 'IVA', total: 'Totale', paymentDetails: 'Coordinate bancarie',
    iban: 'IBAN', bic: 'BIC / SWIFT', sortCode: 'Codice banca', accountNumber: 'Numero conto',
  },
  'pt-PT': {
    nativeName: 'Português',
    invoice: 'Fatura', billTo: 'Cliente', issueDate: 'Data de emissão', dueDate: 'Vencimento',
    description: 'Descrição', qty: 'Qtd.', unit: 'Preço unit.', discount: 'Desc.', amount: 'Valor',
    line1: 'Serviços de consultoria', line2: 'Revisão inicial',
    net: 'Base tributável', vat: 'IVA', total: 'Total', paymentDetails: 'Dados de pagamento',
    iban: 'IBAN', bic: 'BIC / SWIFT', sortCode: 'Código banco', accountNumber: 'N.º de conta',
  },
  'pl-PL': {
    nativeName: 'Polski',
    invoice: 'Faktura', billTo: 'Nabywca', issueDate: 'Data wystawienia', dueDate: 'Termin płatności',
    description: 'Opis', qty: 'Ilość', unit: 'Cena jedn.', discount: 'Rabat', amount: 'Wartość',
    line1: 'Usługi doradcze', line2: 'Przegląd wdrożeniowy',
    net: 'Netto', vat: 'VAT', total: 'Razem brutto', paymentDetails: 'Dane do przelewu',
    iban: 'IBAN', bic: 'BIC / SWIFT', sortCode: 'Kod banku', accountNumber: 'Numer rachunku',
  },
  'sk-SK': {
    nativeName: 'Slovenčina',
    invoice: 'Faktúra', billTo: 'Odberateľ', issueDate: 'Dátum vystavenia', dueDate: 'Splatnosť',
    description: 'Popis', qty: 'Množ.', unit: 'Jedn. cena', discount: 'Zľava', amount: 'Suma',
    line1: 'Poradenské služby', line2: 'Úvodná revízia',
    net: 'Základ dane', vat: 'DPH', total: 'Spolu k úhrade', paymentDetails: 'Platobné údaje',
    iban: 'IBAN', bic: 'BIC / SWIFT', sortCode: 'Kód banky', accountNumber: 'Číslo účtu',
  },
  'hu-HU': {
    nativeName: 'Magyar',
    invoice: 'Számla', billTo: 'Vevő', issueDate: 'Kiállítás kelte', dueDate: 'Fizetési határidő',
    description: 'Megnevezés', qty: 'Menny.', unit: 'Egységár', discount: 'Kedv.', amount: 'Összeg',
    line1: 'Tanácsadási szolgáltatás', line2: 'Induló áttekintés',
    net: 'Nettó', vat: 'ÁFA', total: 'Bruttó összesen', paymentDetails: 'Fizetési adatok',
    iban: 'IBAN', bic: 'BIC / SWIFT', sortCode: 'Bankkód', accountNumber: 'Számlaszám',
  },
  'ro-RO': {
    nativeName: 'Română',
    invoice: 'Factură', billTo: 'Client', issueDate: 'Data emiterii', dueDate: 'Scadență',
    description: 'Descriere', qty: 'Cant.', unit: 'Preț unit.', discount: 'Discount', amount: 'Valoare',
    line1: 'Servicii de consultanță', line2: 'Evaluare inițială',
    net: 'Bază impozabilă', vat: 'TVA', total: 'Total de plată', paymentDetails: 'Date bancare',
    iban: 'IBAN', bic: 'BIC / SWIFT', sortCode: 'Cod bancă', accountNumber: 'Număr cont',
  },
  'bg-BG': {
    nativeName: 'Български',
    invoice: 'Фактура', billTo: 'Получател', issueDate: 'Дата на издаване', dueDate: 'Падеж',
    description: 'Описание', qty: 'Кол.', unit: 'Ед. цена', discount: 'Отстъпка', amount: 'Сума',
    line1: 'Консултантски услуги', line2: 'Първоначален преглед',
    net: 'Данъчна основа', vat: 'ДДС', total: 'Общо за плащане', paymentDetails: 'Банкови данни',
    iban: 'IBAN', bic: 'BIC / SWIFT', sortCode: 'Банков код', accountNumber: 'Сметка',
  },
  'hr-HR': {
    nativeName: 'Hrvatski',
    invoice: 'Račun', billTo: 'Kupac', issueDate: 'Datum izdavanja', dueDate: 'Dospijeće',
    description: 'Opis', qty: 'Kol.', unit: 'Jed. cijena', discount: 'Popust', amount: 'Iznos',
    line1: 'Savjetodavne usluge', line2: 'Početni pregled',
    net: 'Osnovica', vat: 'PDV', total: 'Ukupno', paymentDetails: 'Podaci za plaćanje',
    iban: 'IBAN', bic: 'BIC / SWIFT', sortCode: 'Šifra banke', accountNumber: 'Broj računa',
  },
  'sl-SI': {
    nativeName: 'Slovenščina',
    invoice: 'Račun', billTo: 'Kupec', issueDate: 'Datum izdaje', dueDate: 'Rok plačila',
    description: 'Opis', qty: 'Kol.', unit: 'Cena/enoto', discount: 'Popust', amount: 'Znesek',
    line1: 'Svetovalne storitve', line2: 'Začetni pregled',
    net: 'Osnova', vat: 'DDV', total: 'Za plačilo', paymentDetails: 'Podatki za plačilo',
    iban: 'IBAN', bic: 'BIC / SWIFT', sortCode: 'Koda banke', accountNumber: 'Številka računa',
  },
  'da-DK': {
    nativeName: 'Dansk',
    invoice: 'Faktura', billTo: 'Kunde', issueDate: 'Fakturadato', dueDate: 'Forfaldsdato',
    description: 'Beskrivelse', qty: 'Antal', unit: 'Enhedspris', discount: 'Rabat', amount: 'Beløb',
    line1: 'Rådgivning', line2: 'Opstartsgennemgang',
    net: 'Netto', vat: 'Moms', total: 'I alt', paymentDetails: 'Betalingsoplysninger',
    iban: 'IBAN', bic: 'BIC / SWIFT', sortCode: 'Reg.nr.', accountNumber: 'Kontonummer',
  },
  'sv-SE': {
    nativeName: 'Svenska',
    invoice: 'Faktura', billTo: 'Kund', issueDate: 'Fakturadatum', dueDate: 'Förfallodatum',
    description: 'Beskrivning', qty: 'Antal', unit: 'À-pris', discount: 'Rabatt', amount: 'Belopp',
    line1: 'Rådgivningstjänster', line2: 'Uppstartsgenomgång',
    net: 'Netto', vat: 'Moms', total: 'Att betala', paymentDetails: 'Betalningsuppgifter',
    iban: 'IBAN', bic: 'BIC / SWIFT', sortCode: 'Clearingnr', accountNumber: 'Kontonummer',
  },
  'fi-FI': {
    nativeName: 'Suomi',
    invoice: 'Lasku', billTo: 'Asiakas', issueDate: 'Laskun päiväys', dueDate: 'Eräpäivä',
    description: 'Kuvaus', qty: 'Määrä', unit: 'Yksikköhinta', discount: 'Alennus', amount: 'Summa',
    line1: 'Neuvontapalvelut', line2: 'Aloituskatselmointi',
    net: 'Veroton', vat: 'ALV', total: 'Yhteensä', paymentDetails: 'Maksutiedot',
    iban: 'IBAN', bic: 'BIC / SWIFT', sortCode: 'Pankkitunnus', accountNumber: 'Tilinumero',
  },
  'et-EE': {
    nativeName: 'Eesti',
    invoice: 'Arve', billTo: 'Klient', issueDate: 'Arve kuupäev', dueDate: 'Maksetähtaeg',
    description: 'Kirjeldus', qty: 'Kogus', unit: 'Ühikuhind', discount: 'Allahindlus', amount: 'Summa',
    line1: 'Nõustamisteenused', line2: 'Alustamise ülevaatus',
    net: 'Netosumma', vat: 'KM', total: 'Kokku', paymentDetails: 'Makseandmed',
    iban: 'IBAN', bic: 'BIC / SWIFT', sortCode: 'Pangakood', accountNumber: 'Kontonumber',
  },
  'lv-LV': {
    nativeName: 'Latviešu',
    invoice: 'Rēķins', billTo: 'Klients', issueDate: 'Rēķina datums', dueDate: 'Apmaksas termiņš',
    description: 'Apraksts', qty: 'Daudz.', unit: 'Vien. cena', discount: 'Atlaide', amount: 'Summa',
    line1: 'Konsultāciju pakalpojumi', line2: 'Sākotnējā pārbaude',
    net: 'Summa bez PVN', vat: 'PVN', total: 'Kopā apmaksai', paymentDetails: 'Maksājuma rekvizīti',
    iban: 'IBAN', bic: 'BIC / SWIFT', sortCode: 'Bankas kods', accountNumber: 'Konta numurs',
  },
  'lt-LT': {
    nativeName: 'Lietuvių',
    invoice: 'Sąskaita faktūra', billTo: 'Pirkėjas', issueDate: 'Išrašymo data', dueDate: 'Apmokėti iki',
    description: 'Aprašymas', qty: 'Kiekis', unit: 'Vnt. kaina', discount: 'Nuolaida', amount: 'Suma',
    line1: 'Konsultavimo paslaugos', line2: 'Pradinė peržiūra',
    net: 'Suma be PVM', vat: 'PVM', total: 'Iš viso', paymentDetails: 'Mokėjimo rekvizitai',
    iban: 'IBAN', bic: 'BIC / SWIFT', sortCode: 'Banko kodas', accountNumber: 'Sąskaitos nr.',
  },
  'el-GR': { ...EL, nativeName: 'Ελληνικά (Ελλάδα)' },
  'el-CY': { ...EL, nativeName: 'Ελληνικά (Κύπρος)' },
}

export const previewLocaleWords = (locale: string): PreviewLocaleWords =>
  PREVIEW_LOCALE_WORDS[locale as FinanceInvoiceLocale] ?? PREVIEW_LOCALE_WORDS['en-GB']

const HUMAN_VAT_LABELS: Record<string, string> = {
  AT: 'UID-Nr.', BE: 'BTW / TVA', BG: 'ДДС №', CY: 'VAT / ΦΠΑ', CZ: 'DIČ',
  DE: 'USt-IdNr.', DK: 'CVR / Momsnr.', EE: 'KMKR', ES: 'NIF-IVA', FI: 'ALV-numero',
  FR: 'N° TVA', GB: 'VAT number', GR: 'ΑΦΜ / ΦΠΑ', HR: 'OIB / PDV', HU: 'Adószám (EU)',
  IE: 'VAT number', IT: 'Partita IVA', LT: 'PVM kodas', LU: 'N° TVA', LV: 'PVN numurs',
  MT: 'VAT number', NL: 'BTW-nr.', PL: 'NIP (EU VAT)', PT: 'NIF', RO: 'CIF / TVA',
  SE: 'Momsreg.nr.', SI: 'ID za DDV', SK: 'IČ DPH',
}

export const humanVatLabel = (countryCode: string): string =>
  HUMAN_VAT_LABELS[countryCode] ?? 'VAT number'

export const humanTaxRegistrationLabel = (scheme: string, vatScheme: string, countryCode: string): string => {
  if (scheme === vatScheme) return humanVatLabel(countryCode)
  if (scheme === 'DE_STEUERNUMMER') return 'Steuernummer'
  if (scheme === 'DE_KU_IDNR') return 'KU-IdNr.'
  if (scheme === 'tax_id') return 'Tax ID'
  return scheme
}

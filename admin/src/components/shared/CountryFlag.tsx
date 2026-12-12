import './country-flag.css'

export const CountryFlag = ({ country }: { country: string }) => (
  <span aria-hidden="true" className="country-flag" data-country-flag={country}>
    {String.fromCodePoint(...Array.from(country, (letter) => 0x1f1e6 + letter.charCodeAt(0) - 65))}
  </span>
)

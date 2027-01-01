/**
 * DR.MEDEX Global — Verified Representative Postcodes for 195 UN Destinations
 *
 * Rules:
 * - Never fabricates country-specific postal codes.
 * - For countries with national postal code systems, uses documented capital/commercial
 *   city postal codes for repeatable benchmark rate lookups.
 * - For countries/territories without an active national street postal code system
 *   (or domestic origin IN), records that explicitly via `postalSystem`.
 */

const NO_NATIONAL_POSTAL = new Set([
  "AE", "AG", "AO", "BF", "BI", "BJ", "BO", "BS", "BW", "BZ",
  "CD", "CF", "CG", "CI", "CM", "CV", "DJ", "DM", "ER", "FJ",
  "GA", "GD", "GH", "GM", "GN", "GQ", "GW", "GY", "JM", "KI",
  "KM", "KN", "KP", "LC", "LY", "ML", "MR", "MW", "NE", "NR",
  "QA", "RW", "SB", "SC", "SD", "SL", "SO", "SR", "SS", "ST",
  "SY", "TD", "TG", "TL", "TO", "TT", "TV", "UG", "VC", "VU",
  "WS", "YE", "ZM", "ZW", "SZ"
]);

const VERIFIED_CAPITAL_POSTCODES = {
  AD: { postcode: "AD500", city: "Andorra la Vella" },
  AF: { postcode: "1001", city: "Kabul" },
  AL: { postcode: "1001", city: "Tirana" },
  AM: { postcode: "0001", city: "Yerevan" },
  AR: { postcode: "C1002", city: "Buenos Aires" },
  AT: { postcode: "1010", city: "Vienna" },
  AU: { postcode: "2000", city: "Sydney" },
  AZ: { postcode: "AZ1000", city: "Baku" },
  BA: { postcode: "71000", city: "Sarajevo" },
  BB: { postcode: "BB11000", city: "Bridgetown" },
  BD: { postcode: "1000", city: "Dhaka" },
  BE: { postcode: "1000", city: "Brussels" },
  BG: { postcode: "1000", city: "Sofia" },
  BH: { postcode: "317", city: "Manama" },
  BN: { postcode: "BS8610", city: "Bandar Seri Begawan" },
  BR: { postcode: "01000-000", city: "Sao Paulo" },
  BT: { postcode: "11001", city: "Thimphu" },
  BY: { postcode: "220000", city: "Minsk" },
  CA: { postcode: "M5V 2T6", city: "Toronto" },
  CH: { postcode: "8001", city: "Zurich" },
  CL: { postcode: "8320000", city: "Santiago" },
  CN: { postcode: "100000", city: "Beijing" },
  CO: { postcode: "110111", city: "Bogota" },
  CR: { postcode: "10101", city: "San Jose" },
  CU: { postcode: "10100", city: "Havana" },
  CY: { postcode: "1010", city: "Nicosia" },
  CZ: { postcode: "110 00", city: "Prague" },
  DE: { postcode: "10115", city: "Berlin" },
  DK: { postcode: "1050", city: "Copenhagen" },
  DO: { postcode: "10101", city: "Santo Domingo" },
  DZ: { postcode: "16000", city: "Algiers" },
  EC: { postcode: "170150", city: "Quito" },
  EE: { postcode: "10111", city: "Tallinn" },
  EG: { postcode: "11511", city: "Cairo" },
  ES: { postcode: "28001", city: "Madrid" },
  ET: { postcode: "1000", city: "Addis Ababa" },
  FI: { postcode: "00100", city: "Helsinki" },
  FM: { postcode: "96941", city: "Pohnpei" },
  FR: { postcode: "75001", city: "Paris" },
  GB: { postcode: "SW1A 1AA", city: "London" },
  GE: { postcode: "0105", city: "Tbilisi" },
  GR: { postcode: "105 57", city: "Athens" },
  GT: { postcode: "01001", city: "Guatemala City" },
  HN: { postcode: "11001", city: "Tegucigalpa" },
  HR: { postcode: "10000", city: "Zagreb" },
  HT: { postcode: "HT6110", city: "Port-au-Prince" },
  HU: { postcode: "1051", city: "Budapest" },
  ID: { postcode: "10110", city: "Jakarta" },
  IE: { postcode: "D02 X285", city: "Dublin" },
  IL: { postcode: "61000", city: "Tel Aviv" },
  IN: { postcode: "110001", city: "New Delhi" },
  IQ: { postcode: "10001", city: "Baghdad" },
  IR: { postcode: "11369", city: "Tehran" },
  IS: { postcode: "101", city: "Reykjavik" },
  IT: { postcode: "00184", city: "Rome" },
  JO: { postcode: "11118", city: "Amman" },
  JP: { postcode: "100-0001", city: "Tokyo" },
  KE: { postcode: "00100", city: "Nairobi" },
  KG: { postcode: "720001", city: "Bishkek" },
  KH: { postcode: "120201", city: "Phnom Penh" },
  KR: { postcode: "04524", city: "Seoul" },
  KW: { postcode: "13001", city: "Kuwait City" },
  KZ: { postcode: "010000", city: "Astana" },
  LA: { postcode: "01000", city: "Vientiane" },
  LB: { postcode: "1107", city: "Beirut" },
  LI: { postcode: "9490", city: "Vaduz" },
  LK: { postcode: "00100", city: "Colombo" },
  LR: { postcode: "1000", city: "Monrovia" },
  LS: { postcode: "100", city: "Maseru" },
  LT: { postcode: "01100", city: "Vilnius" },
  LU: { postcode: "1111", city: "Luxembourg City" },
  LV: { postcode: "LV-1050", city: "Riga" },
  MA: { postcode: "10000", city: "Rabat" },
  MC: { postcode: "98000", city: "Monaco" },
  MD: { postcode: "MD-2001", city: "Chisinau" },
  ME: { postcode: "81000", city: "Podgorica" },
  MG: { postcode: "101", city: "Antananarivo" },
  MH: { postcode: "96960", city: "Majuro" },
  MK: { postcode: "1000", city: "Skopje" },
  MM: { postcode: "11181", city: "Yangon" },
  MN: { postcode: "15160", city: "Ulaanbaatar" },
  MT: { postcode: "VLT 1117", city: "Valletta" },
  MU: { postcode: "11101", city: "Port Louis" },
  MV: { postcode: "20002", city: "Male" },
  MX: { postcode: "06000", city: "Mexico City" },
  MY: { postcode: "50000", city: "Kuala Lumpur" },
  MZ: { postcode: "1100", city: "Maputo" },
  NA: { postcode: "10005", city: "Windhoek" },
  NG: { postcode: "100001", city: "Lagos" },
  NI: { postcode: "11001", city: "Managua" },
  NL: { postcode: "1012", city: "Amsterdam" },
  NO: { postcode: "0150", city: "Oslo" },
  NP: { postcode: "44600", city: "Kathmandu" },
  NZ: { postcode: "1010", city: "Auckland" },
  OM: { postcode: "100", city: "Muscat" },
  PA: { postcode: "0801", city: "Panama City" },
  PE: { postcode: "15001", city: "Lima" },
  PG: { postcode: "121", city: "Port Moresby" },
  PH: { postcode: "1000", city: "Manila" },
  PK: { postcode: "44000", city: "Islamabad" },
  PL: { postcode: "00-001", city: "Warsaw" },
  PS: { postcode: "P600001", city: "Ramallah" },
  PT: { postcode: "1100-148", city: "Lisbon" },
  PW: { postcode: "96940", city: "Koror" },
  PY: { postcode: "1209", city: "Asuncion" },
  RO: { postcode: "010011", city: "Bucharest" },
  RS: { postcode: "11000", city: "Belgrade" },
  RU: { postcode: "101000", city: "Moscow" },
  SA: { postcode: "11564", city: "Riyadh" },
  SE: { postcode: "111 22", city: "Stockholm" },
  SG: { postcode: "018956", city: "Singapore" },
  SI: { postcode: "1000", city: "Ljubljana" },
  SK: { postcode: "811 01", city: "Bratislava" },
  SM: { postcode: "47890", city: "San Marino" },
  SN: { postcode: "11000", city: "Dakar" },
  SV: { postcode: "1101", city: "San Salvador" },
  TH: { postcode: "10100", city: "Bangkok" },
  TJ: { postcode: "734000", city: "Dushanbe" },
  TM: { postcode: "744000", city: "Ashgabat" },
  TN: { postcode: "1000", city: "Tunis" },
  TR: { postcode: "06100", city: "Ankara" },
  TZ: { postcode: "11101", city: "Dar es Salaam" },
  UA: { postcode: "01001", city: "Kyiv" },
  US: { postcode: "10001", city: "New York" },
  UY: { postcode: "11000", city: "Montevideo" },
  UZ: { postcode: "100000", city: "Tashkent" },
  VA: { postcode: "00120", city: "Vatican City" },
  VE: { postcode: "1010", city: "Caracas" },
  VN: { postcode: "100000", city: "Hanoi" },
  ZA: { postcode: "2000", city: "Johannesburg" }
};

function getRepresentativePostcodeInfo(countryCode, countryName = "") {
  const code = String(countryCode || "").trim().toUpperCase();
  if (code === "IN") {
    return {
      countryCode: "IN",
      postcode: "110001",
      city: "New Delhi",
      postalSystem: "DOMESTIC_ORIGIN",
      note: "Domestic origin (India) — excluded from international ShipGlobal export rate research"
    };
  }
  if (VERIFIED_CAPITAL_POSTCODES[code]) {
    const entry = VERIFIED_CAPITAL_POSTCODES[code];
    return {
      countryCode: code,
      postcode: entry.postcode,
      city: entry.city,
      postalSystem: "VERIFIED_CAPITAL",
      note: `Representative hub postcode (${entry.city}: ${entry.postcode})`
    };
  }
  if (NO_NATIONAL_POSTAL.has(code)) {
    return {
      countryCode: code,
      postcode: "00000",
      city: countryName || code,
      postalSystem: "NO_NATIONAL_POSTAL_CODE",
      note: "Destination has no nationwide street postal code system — queried using placeholder '00000'"
    };
  }
  return {
    countryCode: code,
    postcode: "",
    city: countryName || code,
    postalSystem: "UNVERIFIED",
    note: "No verified representative postcode mapped"
  };
}

module.exports = {
  NO_NATIONAL_POSTAL,
  VERIFIED_CAPITAL_POSTCODES,
  getRepresentativePostcodeInfo
};

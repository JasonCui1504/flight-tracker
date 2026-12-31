// Bigger passenger airlines: ICAO code, IATA code, name. Only used to show a name,
// to let people type "united 1", and to give FlightAware the unambiguous ICAO
// form. An airline that isn't here still works by its code.
const LIST = `
AAL AA American
AAR OZ Asiana
AAY G4 Allegiant
ACA AC Air Canada
AEA UX Air Europa
AFR AF Air France
AIC AI Air India
AMX AM Aeromexico
ANA NH ANA
ANZ NZ Air New Zealand
ASA AS Alaska
ASH YV Mesa
AUA OS Austrian
AVA AV Avianca
AZU AD Azul
BAW BA British Airways
BEL SN Brussels Airlines
CAL CI China Airlines
CCA CA Air China
CES MU China Eastern
CHH HU Hainan
CMP CM Copa
CPA CX Cathay Pacific
CSN CZ China Southern
CSZ ZH Shenzhen Airlines
DAL DL Delta
DLH LH Lufthansa
EDV 9E Endeavor
EIN EI Aer Lingus
EJU EC easyJet Europe
ELY LY El Al
ENY MQ Envoy
ETD EY Etihad
ETH ET Ethiopian
EVA BR EVA Air
EWG EW Eurowings
EZY U2 easyJet
FDB FZ flydubai
FFT F9 Frontier
FIN AY Finnair
GIA GA Garuda Indonesia
GLO G3 Gol
HAL HA Hawaiian
HVN VN Vietnam Airlines
IBE IB Iberia
ICE FI Icelandair
IGO 6E IndiGo
ITY AZ ITA Airways
JAL JL Japan Airlines
JBU B6 JetBlue
JIA OH PSA
JST JQ Jetstar
JZA QK Jazz
KAL KE Korean Air
KLM KL KLM
KQA KQ Kenya Airways
LAN LA LATAM
LOT LO LOT Polish
MAS MH Malaysia Airlines
MSR MS EgyptAir
MXY MX Breeze
NAX DY Norwegian
NKS NK Spirit
PAL PR Philippine Airlines
PDT PT Piedmont
PIA PK Pakistan International
POE PD Porter
QFA QF Qantas
QTR QR Qatar Airways
QXE QX Horizon
RAM AT Royal Air Maroc
RJA RJ Royal Jordanian
RPA YX Republic
RYR FR Ryanair
SAA SA South African
SAS SK SAS
SCX SY Sun Country
SIA SQ Singapore Airlines
SKW OO SkyWest
SVA SV Saudia
SWA WN Southwest
SWR LX Swiss
TAP TP TAP Air Portugal
TGW TR Scoot
THA TG Thai Airways
THY TK Turkish Airlines
TOM BY TUI
TSC TS Air Transat
UAE EK Emirates
UAL UA United
VIR VS Virgin Atlantic
VJC VJ VietJet
VLG VY Vueling
VOI Y4 Volaris
VOZ VA Virgin Australia
VXP XP Avelo
WJA WS WestJet
WZZ W6 Wizz Air
`;

export type Airline = { icao: string; iata: string; name: string };

const AIRLINES: Airline[] = LIST.trim()
  .split("\n")
  .map((l) => ({ icao: l.slice(0, 3), iata: l.slice(4, 6), name: l.slice(7) }));

export const airlineByCode = (code: string) => AIRLINES.find((a) => a.icao === code || a.iata === code) ?? null;

/**
 * Reads what someone typed as a flight number: "UA 1", "ua0001", "UAL1" or
 * "United 1". Returns null if it isn't one.
 */
export function parseFlightNumber(typed: string): { ident: string; icao: string; airline: Airline | null } | null {
  const s = typed.toUpperCase().replace(/[^A-Z0-9]/g, "");
  let code: string | undefined;
  let number: string | undefined;
  const m = /^((?=\d?[A-Z])[A-Z0-9]{2}|[A-Z]{3})0*([1-9]\d{0,3}[A-Z]?)$/.exec(s);
  if (m) {
    [, code, number] = m;
  } else {
    const n = /^([A-Z]{4,})0*([1-9]\d{0,3})$/.exec(s);
    const plain = (a: Airline) => a.name.toUpperCase().replace(/[^A-Z]/g, "");
    const name = n?.[1].replace(/(AIRLINES|AIRWAYS|AIRLINE)$/, "");
    const hit = name && (AIRLINES.find((a) => plain(a) === name) ?? AIRLINES.find((a) => name.length >= 4 && plain(a).startsWith(name)));
    if (hit) [code, number] = [hit.iata, n![2]];
  }
  if (!code || !number) return null;
  const airline = airlineByCode(code);
  return { ident: (airline?.iata ?? code) + number, icao: (airline?.icao ?? code) + number, airline };
}

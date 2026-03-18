import { flyToLandmark, flyToCoordinates, isFlying } from '../core/camera';
import { LANDMARKS } from '../config/landmarks';
import { CITIES } from '../config/cities';
import { reverseGeocode } from '../utils/google-maps-api';

let barEl: HTMLElement | null = null;
let overlayEl: HTMLElement | null = null;
let activeCityId: string | null = null;
let activeLandmarkId: string | null = null;

export function initLocationsBar(overlay: HTMLElement): void {
  overlayEl = overlay;
  barEl = document.createElement('div');
  barEl.id = 'locations-bar';
  barEl.className = 'hud-panel glow-border';
  barEl.style.cssText = `
    position: absolute;
    bottom: 80px;
    left: 50%;
    transform: translateX(-50%);
    padding: 8px 14px;
    pointer-events: auto;
    z-index: 100;
    max-width: 750px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
  `;

  // Section label + search field
  const topRow = document.createElement('div');
  topRow.style.cssText = 'display: flex; align-items: center; gap: 8px; width: 100%;';
  topRow.innerHTML = `
    <span style="font-family: var(--font-family-mono); font-size: 8px; letter-spacing: 0.2em; color: var(--color-hud-dim);">LOCATIONS</span>
    <div style="flex: 1; position: relative;">
      <input id="loc-search" type="text" placeholder="SEARCH TARGET..." autocomplete="off" style="
        width: 100%;
        background: rgba(20, 20, 30, 0.8);
        border: 1px solid rgba(200, 170, 100, 0.2);
        color: var(--color-hud-accent);
        font-family: var(--font-family-mono);
        font-size: 9px;
        letter-spacing: 0.1em;
        padding: 3px 8px 3px 20px;
        outline: none;
        transition: border-color 0.3s;
      " />
      <span style="position: absolute; left: 6px; top: 50%; transform: translateY(-50%); font-size: 10px; color: var(--color-hud-dim); pointer-events: none;">⌕</span>
    </div>
    <span id="loc-current" style="font-family: var(--font-family-mono); font-size: 9px; color: var(--color-hud-text); white-space: nowrap;"></span>
  `;
  barEl.appendChild(topRow);

  // Landmark pills
  const landmarkRow = document.createElement('div');
  landmarkRow.style.cssText = 'display: flex; gap: 4px; flex-wrap: wrap; justify-content: center;';
  const keys = ['Q', 'W', 'E', 'R'];
  LANDMARKS.forEach((lm, i) => {
    const pill = document.createElement('div');
    pill.className = 'location-pill';
    pill.style.cssText += 'font-size: 8px; padding: 3px 10px;';
    const keyLabel = keys[i] ? `<span style="color: var(--color-hud-accent); font-weight: bold;">${keys[i]}</span> ` : '';
    pill.innerHTML = `${keyLabel}${lm.name.replace('THE ', '')}`;
    pill.addEventListener('click', () => {
      if (isFlying()) return;
      activeLandmarkId = lm.id;
      updatePillStates(landmarkRow, pill);
      flyToLandmark(lm.id);
      updateCurrentLabel(lm.name);
    });
    landmarkRow.appendChild(pill);
  });
  barEl.appendChild(landmarkRow);

  // City pills
  const cityRow = document.createElement('div');
  cityRow.style.cssText = 'display: flex; gap: 4px; flex-wrap: wrap; justify-content: center;';
  for (const city of CITIES) {
    const pill = document.createElement('div');
    pill.className = 'location-pill';
    pill.textContent = city.name;
    pill.addEventListener('click', () => {
      if (isFlying()) return;
      activeCityId = city.id;
      updatePillStates(cityRow, pill);
      flyToCoordinates(city.lat, city.lng, city.height);
      updateCurrentLabel(city.name);
    });
    cityRow.appendChild(pill);
  }
  barEl.appendChild(cityRow);

  overlay.appendChild(barEl);

  // Attach search handler
  const searchInput = barEl.querySelector('#loc-search') as HTMLInputElement;
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const query = searchInput.value.trim();
      if (query && !isFlying()) {
        searchInput.blur();
        void executeSearch(query);
      }
    }
    // Prevent hotkeys from firing while typing
    e.stopPropagation();
  });

  searchInput.addEventListener('focus', () => {
    searchInput.style.borderColor = 'rgba(92, 184, 196, 0.6)';
  });
  searchInput.addEventListener('blur', () => {
    searchInput.style.borderColor = 'rgba(200, 170, 100, 0.2)';
  });
}

// ── Search with cinematic effects ──

async function executeSearch(query: string): Promise<void> {
  const hud = createSearchHUD();
  if (!hud) return;

  // Easter eggs / known targets
  const KNOWN_TARGETS: Record<string, { lat: number; lng: number; name: string }> = {
    // Add your own easter egg: 'your name': { lat: 0, lng: 0, name: 'YOUR NAME — LOCATION' },
    'elon musk': { lat: 25.9975, lng: -97.1572, name: 'ELON MUSK — SPACEX STARBASE, BOCA CHICA' },
    'tim cook': { lat: 37.3349, lng: -122.0090, name: 'TIM COOK — APPLE PARK, CUPERTINO' },
    'mark zuckerberg': { lat: 37.4850, lng: -122.1484, name: 'MARK ZUCKERBERG — META HQ, MENLO PARK' },
    'jeff bezos': { lat: 47.4047, lng: -122.2503, name: 'JEFF BEZOS — BLUE ORIGIN, KENT WA' },
    'bill gates': { lat: 47.6387, lng: -122.3464, name: 'BILL GATES — GATES FOUNDATION, SEATTLE' },
    'vladimir putin': { lat: 55.7520, lng: 37.6175, name: 'VLADIMIR PUTIN — THE KREMLIN, MOSCOW' },
    'xi jinping': { lat: 39.9126, lng: 116.3833, name: 'XI JINPING — ZHONGNANHAI, BEIJING' },
    'pope francis': { lat: 41.9022, lng: 12.4539, name: 'POPE FRANCIS — VATICAN CITY, ROME' },
    'king charles': { lat: 51.5014, lng: -0.1419, name: 'KING CHARLES III — BUCKINGHAM PALACE, LONDON' },
    'kim jong-un': { lat: 39.0550, lng: 125.7625, name: 'KIM JONG-UN — RYONGSONG RESIDENCE, PYONGYANG' },
    'kim jong un': { lat: 39.0550, lng: 125.7625, name: 'KIM JONG-UN — RYONGSONG RESIDENCE, PYONGYANG' },
    'donald trump': { lat: 26.6777, lng: -80.0367, name: 'DONALD TRUMP — MAR-A-LAGO, PALM BEACH' },
    'trump': { lat: 26.6777, lng: -80.0367, name: 'DONALD TRUMP — MAR-A-LAGO, PALM BEACH' },
    'satya nadella': { lat: 47.6396, lng: -122.1283, name: 'SATYA NADELLA — MICROSOFT CAMPUS, REDMOND' },
    'jensen huang': { lat: 37.3707, lng: -121.9637, name: 'JENSEN HUANG — NVIDIA HQ, SANTA CLARA' },
    'sam altman': { lat: 37.7937, lng: -122.3965, name: 'SAM ALTMAN — OPENAI HQ, SAN FRANCISCO' },
    'dario amodei': { lat: 37.7694, lng: -122.3929, name: 'DARIO AMODEI — ANTHROPIC HQ, SAN FRANCISCO' },
    'larry page': { lat: 37.4220, lng: -122.0841, name: 'LARRY PAGE — GOOGLEPLEX, MOUNTAIN VIEW' },
    'warren buffett': { lat: 41.2565, lng: -95.9345, name: 'WARREN BUFFETT — BERKSHIRE HATHAWAY, OMAHA' },
    'queen rania': { lat: 31.9539, lng: 35.9268, name: 'QUEEN RANIA — RAGHADAN PALACE, AMMAN' },
    'narendra modi': { lat: 28.5986, lng: 77.2119, name: 'NARENDRA MODI — 7 LOK KALYAN MARG, NEW DELHI' },
    'modi': { lat: 28.5986, lng: 77.2119, name: 'NARENDRA MODI — 7 LOK KALYAN MARG, NEW DELHI' },
    'friedrich merz': { lat: 52.5186, lng: 13.3761, name: 'FRIEDRICH MERZ — BUNDESTAG, BERLIN' },
    'merz': { lat: 52.5186, lng: 13.3761, name: 'FRIEDRICH MERZ — BUNDESTAG, BERLIN' },

    // ── World Leaders ──
    'joe biden': { lat: 38.8977, lng: -77.0365, name: 'JOE BIDEN — THE WHITE HOUSE, WASHINGTON DC' },
    'emmanuel macron': { lat: 48.8704, lng: 2.3167, name: 'EMMANUEL MACRON — ÉLYSÉE PALACE, PARIS' },
    'macron': { lat: 48.8704, lng: 2.3167, name: 'EMMANUEL MACRON — ÉLYSÉE PALACE, PARIS' },
    'rishi sunak': { lat: 51.5034, lng: -0.1276, name: 'RISHI SUNAK — 10 DOWNING STREET, LONDON' },
    'olaf scholz': { lat: 52.5200, lng: 13.3690, name: 'OLAF SCHOLZ — BUNDESKANZLERAMT, BERLIN' },
    'scholz': { lat: 52.5200, lng: 13.3690, name: 'OLAF SCHOLZ — BUNDESKANZLERAMT, BERLIN' },
    'fumio kishida': { lat: 35.6762, lng: 139.7506, name: 'FUMIO KISHIDA — KANTEI, TOKYO' },
    'justin trudeau': { lat: 45.4443, lng: -75.6939, name: 'JUSTIN TRUDEAU — PARLIAMENT HILL, OTTAWA' },
    'trudeau': { lat: 45.4443, lng: -75.6939, name: 'JUSTIN TRUDEAU — PARLIAMENT HILL, OTTAWA' },
    'recep tayyip erdogan': { lat: 39.9310, lng: 32.7990, name: 'ERDOGAN — PRESIDENTIAL COMPLEX, ANKARA' },
    'erdogan': { lat: 39.9310, lng: 32.7990, name: 'ERDOGAN — PRESIDENTIAL COMPLEX, ANKARA' },
    'benjamin netanyahu': { lat: 31.7725, lng: 35.2250, name: 'BENJAMIN NETANYAHU — KNESSET, JERUSALEM' },
    'netanyahu': { lat: 31.7725, lng: 35.2250, name: 'BENJAMIN NETANYAHU — KNESSET, JERUSALEM' },
    'volodymyr zelensky': { lat: 50.4441, lng: 30.5290, name: 'VOLODYMYR ZELENSKY — BANKOVA STREET, KYIV' },
    'zelensky': { lat: 50.4441, lng: 30.5290, name: 'VOLODYMYR ZELENSKY — BANKOVA STREET, KYIV' },
    'mohammed bin salman': { lat: 24.6384, lng: 46.7133, name: 'MBS — AL YAMAMAH PALACE, RIYADH' },
    'mbs': { lat: 24.6384, lng: 46.7133, name: 'MBS — AL YAMAMAH PALACE, RIYADH' },
    'lula': { lat: -15.7997, lng: -47.8645, name: 'LULA — PALÁCIO DA ALVORADA, BRASÍLIA' },
    'giorgia meloni': { lat: 41.8952, lng: 12.4825, name: 'GIORGIA MELONI — PALAZZO CHIGI, ROME' },
    'pedro sanchez': { lat: 40.4133, lng: -3.7140, name: 'PEDRO SÁNCHEZ — MONCLOA PALACE, MADRID' },
    'alexander lukashenko': { lat: 53.9045, lng: 27.5615, name: 'LUKASHENKO — INDEPENDENCE PALACE, MINSK' },
    'bashar al-assad': { lat: 33.5138, lng: 36.2765, name: 'BASHAR AL-ASSAD — PRESIDENTIAL PALACE, DAMASCUS' },
    'ayatollah khamenei': { lat: 35.6997, lng: 51.3530, name: 'AYATOLLAH KHAMENEI — TEHRAN' },

    // ── Tech Leaders ──
    'sundar pichai': { lat: 37.4220, lng: -122.0841, name: 'SUNDAR PICHAI — GOOGLEPLEX, MOUNTAIN VIEW' },
    'andy jassy': { lat: 47.6223, lng: -122.3367, name: 'ANDY JASSY — AMAZON HQ, SEATTLE' },
    'lisa su': { lat: 37.3811, lng: -121.9674, name: 'LISA SU — AMD HQ, SANTA CLARA' },
    'pat gelsinger': { lat: 37.3875, lng: -121.9636, name: 'PAT GELSINGER — INTEL HQ, SANTA CLARA' },
    'reed hastings': { lat: 37.2614, lng: -121.9759, name: 'REED HASTINGS — NETFLIX HQ, LOS GATOS' },
    'daniel ek': { lat: 59.3369, lng: 18.0624, name: 'DANIEL EK — SPOTIFY HQ, STOCKHOLM' },
    'jack dorsey': { lat: 37.7769, lng: -122.4171, name: 'JACK DORSEY — BLOCK HQ, SAN FRANCISCO' },
    'brian chesky': { lat: 37.7714, lng: -122.4052, name: 'BRIAN CHESKY — AIRBNB HQ, SAN FRANCISCO' },
    'travis kalanick': { lat: 37.7749, lng: -122.4194, name: 'TRAVIS KALANICK — SAN FRANCISCO' },
    'palmer luckey': { lat: 33.6189, lng: -117.9298, name: 'PALMER LUCKEY — ANDURIL HQ, COSTA MESA' },
    'peter thiel': { lat: 37.7862, lng: -122.4012, name: 'PETER THIEL — FOUNDERS FUND, SAN FRANCISCO' },
    'marc andreessen': { lat: 37.4419, lng: -122.1430, name: 'MARC ANDREESSEN — A16Z, MENLO PARK' },
    'patrick collison': { lat: 37.7897, lng: -122.3942, name: 'PATRICK COLLISON — STRIPE HQ, SAN FRANCISCO' },
    'stewart butterfield': { lat: 37.7894, lng: -122.3929, name: 'STEWART BUTTERFIELD — SLACK/SALESFORCE, SF' },
    'demis hassabis': { lat: 51.5336, lng: -0.1260, name: 'DEMIS HASSABIS — DEEPMIND, LONDON' },
    'yann lecun': { lat: 40.7291, lng: -73.9965, name: 'YANN LECUN — META AI / NYU, NEW YORK' },
    'ilya sutskever': { lat: 37.7749, lng: -122.4194, name: 'ILYA SUTSKEVER — SSI, SAN FRANCISCO' },
    'mustafa suleyman': { lat: 47.6396, lng: -122.1283, name: 'MUSTAFA SULEYMAN — MICROSOFT AI, REDMOND' },
    'arvind krishna': { lat: 41.1119, lng: -73.7199, name: 'ARVIND KRISHNA — IBM HQ, ARMONK NY' },
    'gwynne shotwell': { lat: 33.9207, lng: -118.3280, name: 'GWYNNE SHOTWELL — SPACEX HQ, HAWTHORNE' },
    'bob iger': { lat: 34.1558, lng: -118.3254, name: 'BOB IGER — DISNEY HQ, BURBANK' },
    'jamie dimon': { lat: 40.7559, lng: -73.9757, name: 'JAMIE DIMON — JPMORGAN, NEW YORK' },
    'larry fink': { lat: 40.7590, lng: -73.9760, name: 'LARRY FINK — BLACKROCK, NEW YORK' },

    // ── Intelligence & Military ──
    'william burns': { lat: 38.9510, lng: -77.1464, name: 'WILLIAM BURNS — CIA HQ, LANGLEY VA' },
    'cia': { lat: 38.9510, lng: -77.1464, name: 'CIA HEADQUARTERS — LANGLEY, VIRGINIA' },
    'nsa': { lat: 39.1086, lng: -76.7711, name: 'NSA HEADQUARTERS — FORT MEADE, MARYLAND' },
    'mi6': { lat: 51.4872, lng: -0.1244, name: 'MI6 — SIS BUILDING, VAUXHALL, LONDON' },
    'mi5': { lat: 51.4948, lng: -0.1243, name: 'MI5 — THAMES HOUSE, LONDON' },
    'mossad': { lat: 32.1094, lng: 34.8389, name: 'MOSSAD — GLILOT JUNCTION, TEL AVIV' },
    'fsb': { lat: 55.7631, lng: 37.6267, name: 'FSB — LUBYANKA BUILDING, MOSCOW' },
    'pentagon': { lat: 38.8719, lng: -77.0563, name: 'THE PENTAGON — ARLINGTON, VIRGINIA' },
    'area 51': { lat: 37.2431, lng: -115.7930, name: 'AREA 51 — GROOM LAKE, NEVADA' },
    'norad': { lat: 38.7457, lng: -104.8443, name: 'NORAD — CHEYENNE MOUNTAIN, COLORADO' },
    'pine gap': { lat: -23.7990, lng: 133.7370, name: 'PINE GAP — JOINT DEFENCE FACILITY, AUSTRALIA' },
    'gchq': { lat: 51.8986, lng: -2.1244, name: 'GCHQ — CHELTENHAM, UK' },
    'dgse': { lat: 48.8340, lng: 2.3720, name: 'DGSE — FRENCH INTELLIGENCE, PARIS' },
    'bnd': { lat: 52.5129, lng: 13.3827, name: 'BND — BUNDESNACHRICHTENDIENST, BERLIN' },

    // ── Billionaires & Business ──
    'bernard arnault': { lat: 48.8678, lng: 2.3273, name: 'BERNARD ARNAULT — LVMH HQ, PARIS' },
    'gautam adani': { lat: 23.0225, lng: 72.5714, name: 'GAUTAM ADANI — ADANI HQ, AHMEDABAD' },
    'mukesh ambani': { lat: 18.9697, lng: 72.8130, name: 'MUKESH AMBANI — ANTILIA TOWER, MUMBAI' },
    'ambani': { lat: 18.9697, lng: 72.8130, name: 'MUKESH AMBANI — ANTILIA TOWER, MUMBAI' },
    'larry ellison': { lat: 37.5294, lng: -122.2661, name: 'LARRY ELLISON — ORACLE HQ, REDWOOD CITY' },
    'michael bloomberg': { lat: 40.7527, lng: -73.9772, name: 'MICHAEL BLOOMBERG — BLOOMBERG LP, NEW YORK' },
    'rupert murdoch': { lat: 40.7589, lng: -73.9854, name: 'RUPERT MURDOCH — NEWS CORP, NEW YORK' },
    'jack ma': { lat: 30.2741, lng: 120.1551, name: 'JACK MA — ALIBABA HQ, HANGZHOU' },
    'pony ma': { lat: 22.5431, lng: 114.0579, name: 'PONY MA — TENCENT HQ, SHENZHEN' },
    'masayoshi son': { lat: 35.6586, lng: 139.7454, name: 'MASAYOSHI SON — SOFTBANK, TOKYO' },

    // ── Cultural & Historical ──
    'taylor swift': { lat: 36.1627, lng: -86.7816, name: 'TAYLOR SWIFT — NASHVILLE, TENNESSEE' },
    'beyonce': { lat: 29.7604, lng: -95.3698, name: 'BEYONCÉ — HOUSTON, TEXAS' },
    'kanye west': { lat: 34.0522, lng: -118.2437, name: 'KANYE WEST — LOS ANGELES' },
    'oprah winfrey': { lat: 34.4479, lng: -119.2429, name: 'OPRAH WINFREY — MONTECITO, CALIFORNIA' },
    'dalai lama': { lat: 32.2396, lng: 76.3234, name: 'DALAI LAMA — MCLEOD GANJ, DHARAMSALA' },
    'banksy': { lat: 51.4545, lng: -2.5879, name: 'BANKSY — BRISTOL, UK (ALLEGED ORIGIN)' },
    'julian assange': { lat: 51.4994, lng: -0.1248, name: 'JULIAN ASSANGE — BELMARSH PRISON, LONDON' },
    'edward snowden': { lat: 55.7558, lng: 37.6173, name: 'EDWARD SNOWDEN — MOSCOW, RUSSIA' },
    'alexei navalny': { lat: 55.7558, lng: 37.6173, name: 'ALEXEI NAVALNY — MEMORIAL, MOSCOW' },
    'greta thunberg': { lat: 59.3293, lng: 18.0686, name: 'GRETA THUNBERG — STOCKHOLM, SWEDEN' },
    'cristiano ronaldo': { lat: 24.4539, lng: 54.3773, name: 'CRISTIANO RONALDO — AL NASSR, RIYADH' },
    'lionel messi': { lat: 25.7888, lng: -80.1868, name: 'LIONEL MESSI — INTER MIAMI, FORT LAUDERDALE' },

    // ── Historical Figures (locations of significance) ──
    'osama bin laden': { lat: 34.1688, lng: 73.2425, name: 'OSAMA BIN LADEN — ABBOTTABAD COMPOUND, PAKISTAN' },
    'pablo escobar': { lat: 6.2476, lng: -75.5658, name: 'PABLO ESCOBAR — HACIENDA NÁPOLES, MEDELLÍN' },
    'el chapo': { lat: 24.8061, lng: -107.3940, name: 'EL CHAPO — CULIACÁN, SINALOA, MEXICO' },
    'fidel castro': { lat: 23.1136, lng: -82.3666, name: 'FIDEL CASTRO — REVOLUTION PLAZA, HAVANA' },
    'che guevara': { lat: -18.4894, lng: -63.8213, name: 'CHE GUEVARA — LA HIGUERA, BOLIVIA (LAST STAND)' },
    'saddam hussein': { lat: 34.4685, lng: 43.7244, name: 'SADDAM HUSSEIN — TIKRIT, IRAQ' },
    'muammar gaddafi': { lat: 32.8872, lng: 13.1913, name: 'MUAMMAR GADDAFI — BAB AL-AZIZIA, TRIPOLI' },
    'kim il-sung': { lat: 39.0154, lng: 125.7515, name: 'KIM IL-SUNG — KUMSUSAN PALACE, PYONGYANG' },
    'queen elizabeth': { lat: 51.4233, lng: -0.7538, name: 'QUEEN ELIZABETH II — WINDSOR CASTLE' },
    'princess diana': { lat: 52.2745, lng: -1.5994, name: 'PRINCESS DIANA — ALTHORP ESTATE, NORTHAMPTON' },
    'albert einstein': { lat: 52.5200, lng: 13.4050, name: 'ALBERT EINSTEIN — HUMBOLDT UNIVERSITY, BERLIN' },
    'nikola tesla': { lat: 40.7484, lng: -73.9857, name: 'NIKOLA TESLA — NEW YORKER HOTEL, MANHATTAN' },
    'alan turing': { lat: 51.7650, lng: -1.2578, name: 'ALAN TURING — BLETCHLEY PARK, UK' },
    'steve jobs': { lat: 37.3318, lng: -122.0312, name: 'STEVE JOBS — APPLE PARK MEMORIAL, CUPERTINO' },

    // ══════════════════════════════════════════════════════════════
    // ── WORLD LEADERS & POLITICIANS (60) ──
    // ══════════════════════════════════════════════════════════════
    'anthony albanese': { lat: -35.2820, lng: 149.1286, name: 'ANTHONY ALBANESE — PARLIAMENT HOUSE, CANBERRA' },
    'albanese': { lat: -35.2820, lng: 149.1286, name: 'ANTHONY ALBANESE — PARLIAMENT HOUSE, CANBERRA' },
    'christopher luxon': { lat: -41.2784, lng: 174.7767, name: 'CHRISTOPHER LUXON — BEEHIVE, WELLINGTON' },
    'luxon': { lat: -41.2784, lng: 174.7767, name: 'CHRISTOPHER LUXON — BEEHIVE, WELLINGTON' },
    'yoon suk-yeol': { lat: 37.5665, lng: 126.9780, name: 'YOON SUK-YEOL — YONGSAN, SEOUL' },
    'yoon suk yeol': { lat: 37.5665, lng: 126.9780, name: 'YOON SUK-YEOL — YONGSAN, SEOUL' },
    'shigeru ishiba': { lat: 35.6762, lng: 139.7506, name: 'SHIGERU ISHIBA — KANTEI, TOKYO' },
    'ishiba': { lat: 35.6762, lng: 139.7506, name: 'SHIGERU ISHIBA — KANTEI, TOKYO' },
    'lawrence wong': { lat: 1.2894, lng: 103.8500, name: 'LAWRENCE WONG — ISTANA, SINGAPORE' },
    'paetongtarn shinawatra': { lat: 13.7650, lng: 100.5018, name: 'PAETONGTARN SHINAWATRA — GOVERNMENT HOUSE, BANGKOK' },
    'ferdinand marcos jr': { lat: 14.5995, lng: 120.9842, name: 'FERDINAND MARCOS JR — MALACAÑANG PALACE, MANILA' },
    'marcos jr': { lat: 14.5995, lng: 120.9842, name: 'FERDINAND MARCOS JR — MALACAÑANG PALACE, MANILA' },
    'prabowo subianto': { lat: -6.1702, lng: 106.8310, name: 'PRABOWO SUBIANTO — ISTANA MERDEKA, JAKARTA' },
    'prabowo': { lat: -6.1702, lng: 106.8310, name: 'PRABOWO SUBIANTO — ISTANA MERDEKA, JAKARTA' },
    'anwar ibrahim': { lat: 3.1390, lng: 101.6869, name: 'ANWAR IBRAHIM — PERDANA PUTRA, PUTRAJAYA' },
    'anwar': { lat: 3.1390, lng: 101.6869, name: 'ANWAR IBRAHIM — PERDANA PUTRA, PUTRAJAYA' },
    'to lam': { lat: 21.0285, lng: 105.8542, name: 'TO LAM — PRESIDENTIAL PALACE, HANOI' },
    'shehbaz sharif': { lat: 33.7294, lng: 73.0931, name: 'SHEHBAZ SHARIF — PM HOUSE, ISLAMABAD' },
    'muhammad yunus': { lat: 23.7104, lng: 90.4074, name: 'MUHAMMAD YUNUS — CHIEF ADVISER OFFICE, DHAKA' },
    'ranil wickremesinghe': { lat: 6.9271, lng: 79.8612, name: 'RANIL WICKREMESINGHE — PRESIDENTIAL SECRETARIAT, COLOMBO' },
    'abdel fattah el-sisi': { lat: 30.0444, lng: 31.2357, name: 'EL-SISI — HELIOPOLIS PALACE, CAIRO' },
    'el-sisi': { lat: 30.0444, lng: 31.2357, name: 'EL-SISI — HELIOPOLIS PALACE, CAIRO' },
    'cyril ramaphosa': { lat: -25.7479, lng: 28.2293, name: 'CYRIL RAMAPHOSA — UNION BUILDINGS, PRETORIA' },
    'ramaphosa': { lat: -25.7479, lng: 28.2293, name: 'CYRIL RAMAPHOSA — UNION BUILDINGS, PRETORIA' },
    'bola tinubu': { lat: 9.0574, lng: 7.4898, name: 'BOLA TINUBU — ASO ROCK, ABUJA' },
    'tinubu': { lat: 9.0574, lng: 7.4898, name: 'BOLA TINUBU — ASO ROCK, ABUJA' },
    'william ruto': { lat: -1.2921, lng: 36.8219, name: 'WILLIAM RUTO — STATE HOUSE, NAIROBI' },
    'abiy ahmed': { lat: 9.0192, lng: 38.7525, name: 'ABIY AHMED — NATIONAL PALACE, ADDIS ABABA' },
    'aziz akhannouch': { lat: 33.9716, lng: -6.8498, name: 'AZIZ AKHANNOUCH — PM OFFICE, RABAT' },
    'abdelmadjid tebboune': { lat: 36.7538, lng: 3.0588, name: 'ABDELMADJID TEBBOUNE — EL MOURADIA, ALGIERS' },
    'kais saied': { lat: 36.8065, lng: 10.1815, name: 'KAIS SAIED — CARTHAGE PALACE, TUNIS' },
    'mohammed bin zayed': { lat: 24.4539, lng: 54.3773, name: 'MOHAMMED BIN ZAYED — QASR AL WATAN, ABU DHABI' },
    'mbz': { lat: 24.4539, lng: 54.3773, name: 'MOHAMMED BIN ZAYED — QASR AL WATAN, ABU DHABI' },
    'sheikh mohammed bin rashid': { lat: 25.2048, lng: 55.2708, name: 'SHEIKH MOHAMMED — ZABEEL PALACE, DUBAI' },
    'tamim bin hamad': { lat: 25.3548, lng: 51.4384, name: 'TAMIM BIN HAMAD — AMIRI DIWAN, DOHA' },
    'king hamad': { lat: 26.2285, lng: 50.5860, name: 'KING HAMAD — RIFFA PALACE, BAHRAIN' },
    'sheikh mishal al-ahmad': { lat: 29.3759, lng: 47.9774, name: 'SHEIKH MISHAL — BAYAN PALACE, KUWAIT' },
    'sultan haitham': { lat: 23.5880, lng: 58.3829, name: 'SULTAN HAITHAM — AL ALAM PALACE, MUSCAT' },
    'king abdullah ii': { lat: 31.9539, lng: 35.9268, name: 'KING ABDULLAH II — RAGHADAN PALACE, AMMAN' },
    'mohammed shia al-sudani': { lat: 33.3152, lng: 44.3661, name: 'AL-SUDANI — PM OFFICE, GREEN ZONE, BAGHDAD' },
    'hibatullah akhundzada': { lat: 31.6100, lng: 65.7101, name: 'HIBATULLAH AKHUNDZADA — TALIBAN HQ, KANDAHAR' },
    'min aung hlaing': { lat: 19.7633, lng: 96.0785, name: 'MIN AUNG HLAING — NAY PYI TAW, MYANMAR' },
    'hun manet': { lat: 11.5564, lng: 104.9282, name: 'HUN MANET — PEACE PALACE, PHNOM PENH' },
    'thongloun sisoulith': { lat: 17.9757, lng: 102.6331, name: 'THONGLOUN SISOULITH — PRESIDENTIAL PALACE, VIENTIANE' },
    'stevo pendarovski': { lat: 41.9981, lng: 21.4254, name: 'STEVO PENDAROVSKI — VILLA VODNO, SKOPJE' },
    'aleksandar vucic': { lat: 44.8125, lng: 20.4612, name: 'ALEKSANDAR VUČIĆ — PRESIDENCY, BELGRADE' },
    'zoran milanovic': { lat: 45.8150, lng: 15.9819, name: 'ZORAN MILANOVIĆ — PANTOVČAK, ZAGREB' },
    'viktor orban': { lat: 47.5076, lng: 19.0399, name: 'VIKTOR ORBÁN — KARMELITA MONASTERY, BUDAPEST' },
    'orban': { lat: 47.5076, lng: 19.0399, name: 'VIKTOR ORBÁN — KARMELITA MONASTERY, BUDAPEST' },
    'donald tusk': { lat: 52.2297, lng: 21.0122, name: 'DONALD TUSK — CHANCELLERY, WARSAW' },
    'tusk': { lat: 52.2297, lng: 21.0122, name: 'DONALD TUSK — CHANCELLERY, WARSAW' },
    'petr fiala': { lat: 50.0755, lng: 14.4378, name: 'PETR FIALA — STRAKA ACADEMY, PRAGUE' },
    'marcel ciolacu': { lat: 44.4268, lng: 26.1025, name: 'MARCEL CIOLACU — VICTORIA PALACE, BUCHAREST' },
    'rumen radev': { lat: 42.6977, lng: 23.3219, name: 'RUMEN RADEV — PRESIDENTIAL PALACE, SOFIA' },
    'kyriakos mitsotakis': { lat: 37.9795, lng: 23.7357, name: 'KYRIAKOS MITSOTAKIS — MAXIMOS MANSION, ATHENS' },
    'mitsotakis': { lat: 37.9795, lng: 23.7357, name: 'KYRIAKOS MITSOTAKIS — MAXIMOS MANSION, ATHENS' },
    'luis montenegro': { lat: 38.7223, lng: -9.1393, name: 'LUÍS MONTENEGRO — SÃO BENTO PALACE, LISBON' },
    'dick schoof': { lat: 52.0793, lng: 4.3139, name: 'DICK SCHOOF — BINNENHOF, THE HAGUE' },
    'alexander de croo': { lat: 50.8467, lng: 4.3525, name: 'ALEXANDER DE CROO — WETSTRAAT 16, BRUSSELS' },
    'karl nehammer': { lat: 48.2082, lng: 16.3634, name: 'KARL NEHAMMER — BALLHAUSPLATZ, VIENNA' },
    'viola amherd': { lat: 46.9480, lng: 7.4474, name: 'VIOLA AMHERD — FEDERAL PALACE, BERN' },
    'ulf kristersson': { lat: 59.3293, lng: 18.0686, name: 'ULF KRISTERSSON — ROSENBAD, STOCKHOLM' },
    'jonas gahr store': { lat: 59.9139, lng: 10.7522, name: 'JONAS GAHR STØRE — PM OFFICE, OSLO' },
    'mette frederiksen': { lat: 55.6761, lng: 12.5683, name: 'METTE FREDERIKSEN — CHRISTIANSBORG, COPENHAGEN' },
    'petteri orpo': { lat: 60.1699, lng: 24.9384, name: 'PETTERI ORPO — KESÄRANTA, HELSINKI' },
    'simon harris': { lat: 53.3415, lng: -6.2553, name: 'SIMON HARRIS — GOVERNMENT BUILDINGS, DUBLIN' },
    'john swinney': { lat: 55.9533, lng: -3.1883, name: 'JOHN SWINNEY — BUTE HOUSE, EDINBURGH' },
    'vaughan gething': { lat: 51.4816, lng: -3.1791, name: 'VAUGHAN GETHING — SENEDD, CARDIFF' },
    'javier milei': { lat: -34.6083, lng: -58.3702, name: 'JAVIER MILEI — CASA ROSADA, BUENOS AIRES' },
    'milei': { lat: -34.6083, lng: -58.3702, name: 'JAVIER MILEI — CASA ROSADA, BUENOS AIRES' },
    'gabriel boric': { lat: -33.4427, lng: -70.6536, name: 'GABRIEL BORIC — LA MONEDA, SANTIAGO' },
    'gustavo petro': { lat: 4.5981, lng: -74.0758, name: 'GUSTAVO PETRO — CASA DE NARIÑO, BOGOTÁ' },
    'dina boluarte': { lat: -12.0464, lng: -77.0428, name: 'DINA BOLUARTE — GOVERNMENT PALACE, LIMA' },
    'claudia sheinbaum': { lat: 19.4326, lng: -99.1332, name: 'CLAUDIA SHEINBAUM — PALACIO NACIONAL, MEXICO CITY' },
    'sheinbaum': { lat: 19.4326, lng: -99.1332, name: 'CLAUDIA SHEINBAUM — PALACIO NACIONAL, MEXICO CITY' },
    'miguel diaz-canel': { lat: 23.1136, lng: -82.3666, name: 'MIGUEL DÍAZ-CANEL — REVOLUTION PALACE, HAVANA' },
    'nicolas maduro': { lat: 10.5065, lng: -66.9146, name: 'NICOLÁS MADURO — MIRAFLORES PALACE, CARACAS' },
    'maduro': { lat: 10.5065, lng: -66.9146, name: 'NICOLÁS MADURO — MIRAFLORES PALACE, CARACAS' },

    // ══════════════════════════════════════════════════════════════
    // ── MILITARY & INTELLIGENCE (40) ──
    // ══════════════════════════════════════════════════════════════
    'nato hq': { lat: 50.8766, lng: 4.4238, name: 'NATO HEADQUARTERS — BRUSSELS, BELGIUM' },
    'nato': { lat: 50.8766, lng: 4.4238, name: 'NATO HEADQUARTERS — BRUSSELS, BELGIUM' },
    'shape': { lat: 50.5036, lng: 3.7483, name: 'SHAPE — SUPREME HQ ALLIED POWERS EUROPE, MONS' },
    'ramstein': { lat: 49.4369, lng: 7.6003, name: 'RAMSTEIN AIR BASE — KAISERSLAUTERN, GERMANY' },
    'incirlik': { lat: 37.0025, lng: 35.4259, name: 'INCIRLIK AIR BASE — ADANA, TURKEY' },
    'diego garcia': { lat: -7.3195, lng: 72.4229, name: 'DIEGO GARCIA — BRITISH INDIAN OCEAN TERRITORY' },
    'guantanamo': { lat: 19.9024, lng: -75.0961, name: 'GUANTANAMO BAY — NAVAL BASE, CUBA' },
    'guantanamo bay': { lat: 19.9024, lng: -75.0961, name: 'GUANTANAMO BAY — NAVAL BASE, CUBA' },
    'camp david': { lat: 39.6480, lng: -77.4652, name: 'CAMP DAVID — CATOCTIN MOUNTAIN, MARYLAND' },
    'cheyenne mountain': { lat: 38.7457, lng: -104.8443, name: 'CHEYENNE MOUNTAIN COMPLEX — COLORADO SPRINGS' },
    'fort liberty': { lat: 35.1393, lng: -78.9970, name: 'FORT LIBERTY (BRAGG) — FAYETTEVILLE, NC' },
    'fort bragg': { lat: 35.1393, lng: -78.9970, name: 'FORT LIBERTY (BRAGG) — FAYETTEVILLE, NC' },
    'west point': { lat: 41.3915, lng: -73.9566, name: 'WEST POINT — US MILITARY ACADEMY, NEW YORK' },
    'annapolis': { lat: 38.9822, lng: -76.4836, name: 'US NAVAL ACADEMY — ANNAPOLIS, MARYLAND' },
    'sandhurst': { lat: 51.3480, lng: -0.7698, name: 'ROYAL MILITARY ACADEMY SANDHURST — UK' },
    'saint-cyr': { lat: 48.8066, lng: 2.0794, name: 'ÉCOLE SPÉCIALE MILITAIRE DE SAINT-CYR — FRANCE' },
    'quantico': { lat: 38.5227, lng: -77.3178, name: 'MCB QUANTICO — FBI ACADEMY, VIRGINIA' },
    'langley afb': { lat: 37.0832, lng: -76.3604, name: 'LANGLEY AIR FORCE BASE — HAMPTON, VIRGINIA' },
    'nellis afb': { lat: 36.2361, lng: -115.0353, name: 'NELLIS AIR FORCE BASE — LAS VEGAS, NEVADA' },
    'edwards afb': { lat: 34.9054, lng: -117.8837, name: 'EDWARDS AIR FORCE BASE — CALIFORNIA' },
    'vandenberg': { lat: 34.7420, lng: -120.5724, name: 'VANDENBERG SPACE FORCE BASE — CALIFORNIA' },
    'cape canaveral': { lat: 28.3922, lng: -80.6077, name: 'CAPE CANAVERAL SPACE FORCE STATION — FLORIDA' },
    'baikonur': { lat: 45.9650, lng: 63.3050, name: 'BAIKONUR COSMODROME — KAZAKHSTAN' },
    'jiuquan': { lat: 40.9605, lng: 100.2914, name: 'JIUQUAN LAUNCH CENTER — GANSU, CHINA' },
    'plesetsk': { lat: 62.9271, lng: 40.5777, name: 'PLESETSK COSMODROME — ARKHANGELSK, RUSSIA' },
    'woomera': { lat: -31.1656, lng: 136.8321, name: 'WOOMERA TEST RANGE — SOUTH AUSTRALIA' },
    'dimona': { lat: 31.0015, lng: 35.1447, name: 'DIMONA NUCLEAR FACILITY — NEGEV, ISRAEL' },
    'yongbyon': { lat: 39.7997, lng: 125.7537, name: 'YONGBYON NUCLEAR COMPLEX — NORTH KOREA' },
    'natanz': { lat: 33.7244, lng: 51.7275, name: 'NATANZ ENRICHMENT FACILITY — IRAN' },
    'kahuta': { lat: 33.5942, lng: 73.3865, name: 'KAHUTA RESEARCH LABS — PAKISTAN NUCLEAR' },
    'barc mumbai': { lat: 19.0100, lng: 72.9226, name: 'BARC — BHABHA ATOMIC RESEARCH CENTRE, MUMBAI' },
    'los alamos': { lat: 35.8800, lng: -106.3031, name: 'LOS ALAMOS NATIONAL LABORATORY — NEW MEXICO' },
    'oak ridge': { lat: 35.9312, lng: -84.3101, name: 'OAK RIDGE NATIONAL LABORATORY — TENNESSEE' },
    'porton down': { lat: 51.1323, lng: -1.7090, name: 'PORTON DOWN — DSTL, WILTSHIRE, UK' },
    'unit 8200': { lat: 32.1094, lng: 34.8389, name: 'UNIT 8200 — IDF SIGINT, HERZLIYA, ISRAEL' },
    'gru moscow': { lat: 55.7823, lng: 37.5844, name: 'GRU HEADQUARTERS — KHODINKA, MOSCOW' },
    'gru': { lat: 55.7823, lng: 37.5844, name: 'GRU HEADQUARTERS — KHODINKA, MOSCOW' },
    'svr moscow': { lat: 55.5855, lng: 37.5183, name: 'SVR HEADQUARTERS — YASENEVO, MOSCOW' },
    'svr': { lat: 55.5855, lng: 37.5183, name: 'SVR HEADQUARTERS — YASENEVO, MOSCOW' },
    'mss beijing': { lat: 39.9042, lng: 116.4074, name: 'MSS HEADQUARTERS — MINISTRY STATE SECURITY, BEIJING' },
    'isi islamabad': { lat: 33.7294, lng: 73.0551, name: 'ISI HEADQUARTERS — AABPARA, ISLAMABAD' },
    'isi': { lat: 33.7294, lng: 73.0551, name: 'ISI HEADQUARTERS — AABPARA, ISLAMABAD' },
    'raw delhi': { lat: 28.6129, lng: 77.2295, name: 'RAW HEADQUARTERS — CGO COMPLEX, NEW DELHI' },
    'raw': { lat: 28.6129, lng: 77.2295, name: 'RAW HEADQUARTERS — CGO COMPLEX, NEW DELHI' },
    'asis canberra': { lat: -35.3075, lng: 149.1244, name: 'ASIS HEADQUARTERS — CANBERRA, AUSTRALIA' },
    'cni madrid': { lat: 40.4534, lng: -3.6883, name: 'CNI HEADQUARTERS — SPANISH INTELLIGENCE, MADRID' },
    'aivd': { lat: 52.0858, lng: 5.1789, name: 'AIVD HEADQUARTERS — ZOETERMEER, NETHERLANDS' },

    // ══════════════════════════════════════════════════════════════
    // ── TECH & SCIENCE (50) ──
    // ══════════════════════════════════════════════════════════════
    'linus torvalds': { lat: 45.5152, lng: -122.6784, name: 'LINUS TORVALDS — PORTLAND, OREGON' },
    'vint cerf': { lat: 38.8816, lng: -77.1722, name: 'VINT CERF — GOOGLE RESTON, VIRGINIA' },
    'tim berners-lee': { lat: 42.3601, lng: -71.0942, name: 'TIM BERNERS-LEE — MIT CSAIL, CAMBRIDGE MA' },
    'satoshi nakamoto': { lat: 35.6762, lng: 139.6503, name: 'SATOSHI NAKAMOTO — MYSTERY, TOKYO (ALLEGED)' },
    'sergey brin': { lat: 37.4220, lng: -122.0841, name: 'SERGEY BRIN — GOOGLEPLEX, MOUNTAIN VIEW' },
    'susan wojcicki': { lat: 37.4220, lng: -122.0841, name: 'SUSAN WOJCICKI — MEMORIAL, GOOGLE, MOUNTAIN VIEW' },
    'sheryl sandberg': { lat: 37.4850, lng: -122.1484, name: 'SHERYL SANDBERG — META HQ, MENLO PARK' },
    'marissa mayer': { lat: 37.7749, lng: -122.4194, name: 'MARISSA MAYER — SAN FRANCISCO' },
    'meg whitman': { lat: 37.4013, lng: -122.1486, name: 'MEG WHITMAN — ATHERTON, SILICON VALLEY' },
    'ginni rometty': { lat: 41.1119, lng: -73.7199, name: 'GINNI ROMETTY — IBM, ARMONK NY' },
    'safra catz': { lat: 37.5294, lng: -122.2661, name: 'SAFRA CATZ — ORACLE HQ, REDWOOD CITY' },
    'hasso plattner': { lat: 49.2944, lng: 8.6434, name: 'HASSO PLATTNER — SAP HQ, WALLDORF, GERMANY' },
    'dietmar hopp': { lat: 49.2944, lng: 8.6434, name: 'DIETMAR HOPP — SAP, WALLDORF, GERMANY' },
    'klaus schwab': { lat: 46.8115, lng: 9.8362, name: 'KLAUS SCHWAB — WORLD ECONOMIC FORUM, DAVOS' },
    'wef davos': { lat: 46.8115, lng: 9.8362, name: 'WORLD ECONOMIC FORUM — DAVOS, SWITZERLAND' },
    'cern': { lat: 46.2335, lng: 6.0461, name: 'CERN — EUROPEAN NUCLEAR RESEARCH, GENEVA' },
    'iter': { lat: 43.7073, lng: 5.7607, name: 'ITER FUSION REACTOR — CADARACHE, FRANCE' },
    'ligo hanford': { lat: 46.4551, lng: -119.4077, name: 'LIGO HANFORD OBSERVATORY — WASHINGTON STATE' },
    'fermilab': { lat: 41.8322, lng: -88.2573, name: 'FERMILAB — BATAVIA, ILLINOIS' },
    'slac': { lat: 37.4192, lng: -122.2042, name: 'SLAC NATIONAL ACCELERATOR — STANFORD, CALIFORNIA' },
    'jony ive': { lat: 37.7749, lng: -122.4194, name: 'JONY IVE — LOVEFROM, SAN FRANCISCO' },
    'craig federighi': { lat: 37.3349, lng: -122.0090, name: 'CRAIG FEDERIGHI — APPLE PARK, CUPERTINO' },
    'phil schiller': { lat: 37.3349, lng: -122.0090, name: 'PHIL SCHILLER — APPLE PARK, CUPERTINO' },
    'john carmack': { lat: 32.7767, lng: -96.7970, name: 'JOHN CARMACK — DALLAS, TEXAS' },
    'gabe newell': { lat: 47.6147, lng: -122.1959, name: 'GABE NEWELL — VALVE HQ, BELLEVUE WA' },
    'bobby kotick': { lat: 34.0358, lng: -118.4695, name: 'BOBBY KOTICK — ACTIVISION, SANTA MONICA' },
    'shigeru miyamoto': { lat: 34.9692, lng: 135.7556, name: 'SHIGERU MIYAMOTO — NINTENDO HQ, KYOTO' },
    'miyamoto': { lat: 34.9692, lng: 135.7556, name: 'SHIGERU MIYAMOTO — NINTENDO HQ, KYOTO' },
    'hideo kojima': { lat: 35.6580, lng: 139.7016, name: 'HIDEO KOJIMA — KOJIMA PRODUCTIONS, TOKYO' },
    'mark cerny': { lat: 34.0522, lng: -118.2437, name: 'MARK CERNY — CERNY GAMES, LOS ANGELES' },
    'kevin systrom': { lat: 37.7749, lng: -122.4194, name: 'KEVIN SYSTROM — INSTAGRAM FOUNDER, SAN FRANCISCO' },
    'evan spiegel': { lat: 34.0195, lng: -118.4912, name: 'EVAN SPIEGEL — SNAP HQ, SANTA MONICA' },
    'jan koum': { lat: 37.4850, lng: -122.1484, name: 'JAN KOUM — WHATSAPP/META, MENLO PARK' },
    'drew houston': { lat: 37.7749, lng: -122.3913, name: 'DREW HOUSTON — DROPBOX HQ, SAN FRANCISCO' },
    'aaron levie': { lat: 37.5630, lng: -122.3255, name: 'AARON LEVIE — BOX HQ, REDWOOD CITY' },
    'tobi lutke': { lat: 45.4215, lng: -75.6972, name: 'TOBI LÜTKE — SHOPIFY HQ, OTTAWA' },
    'tobi lütke': { lat: 45.4215, lng: -75.6972, name: 'TOBI LÜTKE — SHOPIFY HQ, OTTAWA' },
    'whitney wolfe herd': { lat: 30.2672, lng: -97.7431, name: 'WHITNEY WOLFE HERD — BUMBLE HQ, AUSTIN TX' },
    'ben silbermann': { lat: 37.7749, lng: -122.4194, name: 'BEN SILBERMANN — PINTEREST, SAN FRANCISCO' },
    'frank slootman': { lat: 37.5630, lng: -121.9830, name: 'FRANK SLOOTMAN — SNOWFLAKE, BOZEMAN/SF' },
    'dylan field': { lat: 37.7749, lng: -122.4194, name: 'DYLAN FIELD — FIGMA HQ, SAN FRANCISCO' },
    'alexandr wang': { lat: 37.7749, lng: -122.4194, name: 'ALEXANDR WANG — SCALE AI, SAN FRANCISCO' },
    'chris lattner': { lat: 37.4419, lng: -122.1430, name: 'CHRIS LATTNER — MODULAR, SILICON VALLEY' },
    'george hotz': { lat: 37.7749, lng: -122.4194, name: 'GEORGE HOTZ — COMMA.AI / TINYGRAD, SAN FRANCISCO' },
    'emad mostaque': { lat: 51.5074, lng: -0.1278, name: 'EMAD MOSTAQUE — STABILITY AI, LONDON' },
    'clement delangue': { lat: 40.7128, lng: -74.0060, name: 'CLÉMENT DELANGUE — HUGGING FACE, NEW YORK' },
    'mira murati': { lat: 37.7937, lng: -122.3965, name: 'MIRA MURATI — OPENAI, SAN FRANCISCO' },
    'greg brockman': { lat: 37.7937, lng: -122.3965, name: 'GREG BROCKMAN — OPENAI, SAN FRANCISCO' },
    'connor leahy': { lat: 51.5074, lng: -0.1278, name: 'CONNOR LEAHY — CONJECTURE, LONDON' },
    'guillaume lample': { lat: 48.8566, lng: 2.3522, name: 'GUILLAUME LAMPLE — MISTRAL AI, PARIS' },
    'arthur mensch': { lat: 48.8566, lng: 2.3522, name: 'ARTHUR MENSCH — MISTRAL AI, PARIS' },

    // ══════════════════════════════════════════════════════════════
    // ── BILLIONAIRES & BUSINESS (50) ──
    // ══════════════════════════════════════════════════════════════
    'carlos slim': { lat: 19.4326, lng: -99.1332, name: 'CARLOS SLIM — GRUPO CARSO, MEXICO CITY' },
    'francoise bettencourt meyers': { lat: 48.8762, lng: 2.3183, name: 'FRANÇOISE BETTENCOURT MEYERS — L\'ORÉAL, PARIS' },
    'amancio ortega': { lat: 43.3713, lng: -8.4188, name: 'AMANCIO ORTEGA — INDITEX/ZARA, A CORUÑA' },
    'zhong shanshan': { lat: 30.2741, lng: 120.1551, name: 'ZHONG SHANSHAN — NONGFU SPRING, HANGZHOU' },
    'steve ballmer': { lat: 34.0430, lng: -118.2673, name: 'STEVE BALLMER — LA CLIPPERS, LOS ANGELES' },
    'mackenzie scott': { lat: 47.6062, lng: -122.3321, name: 'MACKENZIE SCOTT — SEATTLE, WASHINGTON' },
    'phil knight': { lat: 45.5072, lng: -122.8291, name: 'PHIL KNIGHT — NIKE HQ, BEAVERTON OR' },
    'jim walton': { lat: 36.3729, lng: -94.2088, name: 'JIM WALTON — ARVEST BANK, BENTONVILLE AR' },
    'rob walton': { lat: 36.3729, lng: -94.2088, name: 'ROB WALTON — WALMART, BENTONVILLE AR' },
    'alice walton': { lat: 36.3729, lng: -94.2088, name: 'ALICE WALTON — CRYSTAL BRIDGES, BENTONVILLE AR' },
    'charles koch': { lat: 37.6872, lng: -97.3301, name: 'CHARLES KOCH — KOCH INDUSTRIES, WICHITA KS' },
    'david geffen': { lat: 34.0259, lng: -118.7798, name: 'DAVID GEFFEN — MALIBU, CALIFORNIA' },
    'george soros': { lat: 40.7614, lng: -73.9776, name: 'GEORGE SOROS — OPEN SOCIETY, NEW YORK' },
    'soros': { lat: 40.7614, lng: -73.9776, name: 'GEORGE SOROS — OPEN SOCIETY, NEW YORK' },
    'ray dalio': { lat: 41.1415, lng: -73.3579, name: 'RAY DALIO — BRIDGEWATER, WESTPORT CT' },
    'ken griffin': { lat: 25.7617, lng: -80.1918, name: 'KEN GRIFFIN — CITADEL, MIAMI' },
    'howard schultz': { lat: 47.5806, lng: -122.3354, name: 'HOWARD SCHULTZ — STARBUCKS HQ, SEATTLE' },
    'richard branson': { lat: 18.5160, lng: -64.3722, name: 'RICHARD BRANSON — NECKER ISLAND, BVI' },
    'branson': { lat: 18.5160, lng: -64.3722, name: 'RICHARD BRANSON — NECKER ISLAND, BVI' },
    'roman abramovich': { lat: 41.0082, lng: 28.9784, name: 'ROMAN ABRAMOVICH — ISTANBUL, TURKEY' },
    'alisher usmanov': { lat: 41.2995, lng: 69.2401, name: 'ALISHER USMANOV — TASHKENT, UZBEKISTAN' },
    'lakshmi mittal': { lat: 51.5024, lng: -0.1516, name: 'LAKSHMI MITTAL — ARCELORMITTAL, LONDON' },
    'ratan tata': { lat: 18.9300, lng: 72.8350, name: 'RATAN TATA — BOMBAY HOUSE, MUMBAI' },
    'azim premji': { lat: 12.9352, lng: 77.6245, name: 'AZIM PREMJI — WIPRO HQ, BANGALORE' },
    'narayana murthy': { lat: 12.9279, lng: 77.6271, name: 'N.R. NARAYANA MURTHY — INFOSYS, BANGALORE' },
    'ma huateng': { lat: 22.5431, lng: 114.0579, name: 'MA HUATENG — TENCENT HQ, SHENZHEN' },
    'zhang yiming': { lat: 39.9042, lng: 116.4074, name: 'ZHANG YIMING — BYTEDANCE, BEIJING' },
    'lei jun': { lat: 39.9807, lng: 116.3073, name: 'LEI JUN — XIAOMI HQ, BEIJING' },
    'ren zhengfei': { lat: 22.5951, lng: 113.9710, name: 'REN ZHENGFEI — HUAWEI HQ, SHENZHEN' },
    'robin li': { lat: 40.0565, lng: 116.3076, name: 'ROBIN LI — BAIDU HQ, BEIJING' },
    'lee jae-yong': { lat: 37.4563, lng: 127.0432, name: 'LEE JAE-YONG — SAMSUNG, SEOCHO, SEOUL' },
    'tadashi yanai': { lat: 35.6762, lng: 139.7635, name: 'TADASHI YANAI — UNIQLO/FAST RETAILING, TOKYO' },
    'akio toyoda': { lat: 35.0826, lng: 137.1546, name: 'AKIO TOYODA — TOYOTA CITY, AICHI, JAPAN' },
    'dietrich mateschitz': { lat: 47.8095, lng: 13.0550, name: 'DIETRICH MATESCHITZ — RED BULL MEMORIAL, SALZBURG' },
    'ingvar kamprad': { lat: 56.6744, lng: 13.5546, name: 'INGVAR KAMPRAD — IKEA MEMORIAL, ÄLMHULT, SWEDEN' },
    'hans vestberg': { lat: 40.7580, lng: -73.9855, name: 'HANS VESTBERG — VERIZON HQ, NEW YORK' },
    'craig newmark': { lat: 37.7749, lng: -122.4194, name: 'CRAIG NEWMARK — CRAIGSLIST, SAN FRANCISCO' },
    'michael dell': { lat: 30.3922, lng: -97.7431, name: 'MICHAEL DELL — DELL HQ, ROUND ROCK TX' },
    'sam bankman-fried': { lat: 37.7749, lng: -122.4194, name: 'SAM BANKMAN-FRIED — FTX (INCARCERATED)' },
    'sbf': { lat: 37.7749, lng: -122.4194, name: 'SAM BANKMAN-FRIED — FTX (INCARCERATED)' },
    'elizabeth holmes': { lat: 37.4419, lng: -122.1430, name: 'ELIZABETH HOLMES — THERANOS (INCARCERATED)' },
    'do kwon': { lat: 42.4410, lng: 19.2636, name: 'DO KWON — TERRA/LUNA (DETAINED, MONTENEGRO)' },
    'changpeng zhao': { lat: 25.2048, lng: 55.2708, name: 'CHANGPENG ZHAO (CZ) — BINANCE, DUBAI' },
    'cz binance': { lat: 25.2048, lng: 55.2708, name: 'CHANGPENG ZHAO (CZ) — BINANCE, DUBAI' },

    // ══════════════════════════════════════════════════════════════
    // ── CULTURAL & ENTERTAINMENT (50) ──
    // ══════════════════════════════════════════════════════════════
    'drake': { lat: 43.6532, lng: -79.3832, name: 'DRAKE — TORONTO, CANADA' },
    'rihanna': { lat: 34.0522, lng: -118.2437, name: 'RIHANNA — LOS ANGELES' },
    'lady gaga': { lat: 40.7128, lng: -74.0060, name: 'LADY GAGA — NEW YORK CITY' },
    'adele': { lat: 51.5074, lng: -0.1278, name: 'ADELE — LONDON, UK' },
    'ed sheeran': { lat: 52.2453, lng: 1.1510, name: 'ED SHEERAN — FRAMLINGHAM, SUFFOLK' },
    'bts': { lat: 37.5245, lng: 127.0480, name: 'BTS / HYBE — YONGSAN, SEOUL' },
    'hybe': { lat: 37.5245, lng: 127.0480, name: 'HYBE ENTERTAINMENT — YONGSAN, SEOUL' },
    'billie eilish': { lat: 34.0736, lng: -118.4004, name: 'BILLIE EILISH — LOS ANGELES' },
    'bad bunny': { lat: 18.4655, lng: -66.1057, name: 'BAD BUNNY — SAN JUAN, PUERTO RICO' },
    'shakira': { lat: 25.7617, lng: -80.1918, name: 'SHAKIRA — MIAMI, FLORIDA' },
    'the weeknd': { lat: 43.6532, lng: -79.3832, name: 'THE WEEKND — TORONTO, CANADA' },
    'jay-z': { lat: 40.6892, lng: -73.9857, name: 'JAY-Z — ROC NATION, NEW YORK' },
    'jay z': { lat: 40.6892, lng: -73.9857, name: 'JAY-Z — ROC NATION, NEW YORK' },
    'eminem': { lat: 42.3314, lng: -83.0458, name: 'EMINEM — DETROIT, MICHIGAN' },
    'snoop dogg': { lat: 33.7701, lng: -118.1937, name: 'SNOOP DOGG — LONG BEACH, CALIFORNIA' },
    'kendrick lamar': { lat: 33.8958, lng: -118.2201, name: 'KENDRICK LAMAR — COMPTON, CALIFORNIA' },
    'travis scott': { lat: 29.7604, lng: -95.3698, name: 'TRAVIS SCOTT — HOUSTON, TEXAS' },
    'post malone': { lat: 30.2672, lng: -97.7431, name: 'POST MALONE — AUSTIN, TEXAS' },
    'dua lipa': { lat: 51.5074, lng: -0.1278, name: 'DUA LIPA — LONDON, UK' },
    'harry styles': { lat: 51.5074, lng: -0.1278, name: 'HARRY STYLES — LONDON, UK' },
    'olivia rodrigo': { lat: 34.0522, lng: -118.2437, name: 'OLIVIA RODRIGO — LOS ANGELES' },
    'tom hanks': { lat: 34.0522, lng: -118.2437, name: 'TOM HANKS — LOS ANGELES' },
    'leonardo dicaprio': { lat: 34.0522, lng: -118.2437, name: 'LEONARDO DICAPRIO — LOS ANGELES' },
    'brad pitt': { lat: 34.0522, lng: -118.2437, name: 'BRAD PITT — LOS ANGELES' },
    'tom cruise': { lat: 27.9659, lng: -82.8001, name: 'TOM CRUISE — SCIENTOLOGY HQ, CLEARWATER FL' },
    'keanu reeves': { lat: 34.0522, lng: -118.2437, name: 'KEANU REEVES — LOS ANGELES' },
    'margot robbie': { lat: 34.0522, lng: -118.2437, name: 'MARGOT ROBBIE — LOS ANGELES' },
    'zendaya': { lat: 34.0522, lng: -118.2437, name: 'ZENDAYA — LOS ANGELES' },
    'timothee chalamet': { lat: 40.7128, lng: -74.0060, name: 'TIMOTHÉE CHALAMET — NEW YORK CITY' },
    'ryan reynolds': { lat: 49.2827, lng: -123.1207, name: 'RYAN REYNOLDS — VANCOUVER / NEW YORK' },
    'dwayne johnson': { lat: 34.0522, lng: -118.2437, name: 'DWAYNE JOHNSON — LOS ANGELES' },
    'the rock': { lat: 34.0522, lng: -118.2437, name: 'DWAYNE "THE ROCK" JOHNSON — LOS ANGELES' },
    'will smith': { lat: 34.0522, lng: -118.2437, name: 'WILL SMITH — LOS ANGELES' },
    'steven spielberg': { lat: 34.1381, lng: -118.3534, name: 'STEVEN SPIELBERG — AMBLIN, UNIVERSAL CITY' },
    'christopher nolan': { lat: 34.0522, lng: -118.2437, name: 'CHRISTOPHER NOLAN — LOS ANGELES' },
    'martin scorsese': { lat: 40.7128, lng: -74.0060, name: 'MARTIN SCORSESE — NEW YORK CITY' },
    'james cameron': { lat: -41.2866, lng: 174.7756, name: 'JAMES CAMERON — WELLINGTON, NEW ZEALAND' },
    'quentin tarantino': { lat: 32.0853, lng: 34.7818, name: 'QUENTIN TARANTINO — TEL AVIV, ISRAEL' },
    'hayao miyazaki': { lat: 35.6939, lng: 139.5707, name: 'HAYAO MIYAZAKI — STUDIO GHIBLI, KOGANEI, TOKYO' },
    'studio ghibli': { lat: 35.6939, lng: 139.5707, name: 'STUDIO GHIBLI — KOGANEI, TOKYO' },
    'jk rowling': { lat: 55.9533, lng: -3.1883, name: 'J.K. ROWLING — EDINBURGH, SCOTLAND' },
    'george rr martin': { lat: 35.6870, lng: -105.9378, name: 'GEORGE R.R. MARTIN — SANTA FE, NEW MEXICO' },
    'stephen king': { lat: 44.8016, lng: -68.7712, name: 'STEPHEN KING — BANGOR, MAINE' },
    'haruki murakami': { lat: 35.6762, lng: 139.6503, name: 'HARUKI MURAKAMI — TOKYO, JAPAN' },
    'david beckham': { lat: 25.7617, lng: -80.1918, name: 'DAVID BECKHAM — INTER MIAMI, FLORIDA' },
    'lewis hamilton': { lat: 43.7384, lng: 7.4246, name: 'LEWIS HAMILTON — MONACO' },
    'max verstappen': { lat: 43.7384, lng: 7.4246, name: 'MAX VERSTAPPEN — MONACO' },
    'roger federer': { lat: 47.5596, lng: 7.5886, name: 'ROGER FEDERER — BASEL, SWITZERLAND' },
    'serena williams': { lat: 26.7153, lng: -80.0534, name: 'SERENA WILLIAMS — PALM BEACH, FLORIDA' },
    'lebron james': { lat: 34.0522, lng: -118.2437, name: 'LEBRON JAMES — LOS ANGELES' },
    'lebron': { lat: 34.0522, lng: -118.2437, name: 'LEBRON JAMES — LOS ANGELES' },
    'steph curry': { lat: 37.7680, lng: -122.3877, name: 'STEPH CURRY — CHASE CENTER, SAN FRANCISCO' },
    'shohei ohtani': { lat: 34.0739, lng: -118.2400, name: 'SHOHEI OHTANI — DODGER STADIUM, LOS ANGELES' },
    'conor mcgregor': { lat: 53.3498, lng: -6.2603, name: 'CONOR MCGREGOR — DUBLIN, IRELAND' },
    'dana white': { lat: 36.1699, lng: -115.1398, name: 'DANA WHITE — UFC HQ, LAS VEGAS' },

    // ══════════════════════════════════════════════════════════════
    // ── HISTORICAL & SIGNIFICANT LOCATIONS (50) ──
    // ══════════════════════════════════════════════════════════════
    'rasputin': { lat: 59.9394, lng: 30.2981, name: 'RASPUTIN — YUSUPOV PALACE, ST PETERSBURG' },
    'napoleon': { lat: 48.8550, lng: 2.3125, name: 'NAPOLEON — LES INVALIDES, PARIS' },
    'churchill': { lat: 51.2502, lng: 0.0073, name: 'WINSTON CHURCHILL — CHARTWELL, KENT' },
    'winston churchill': { lat: 51.2502, lng: 0.0073, name: 'WINSTON CHURCHILL — CHARTWELL, KENT' },
    'fdr': { lat: 41.7668, lng: -73.9375, name: 'FRANKLIN D. ROOSEVELT — HYDE PARK, NEW YORK' },
    'franklin roosevelt': { lat: 41.7668, lng: -73.9375, name: 'FRANKLIN D. ROOSEVELT — HYDE PARK, NEW YORK' },
    'jfk': { lat: 38.8783, lng: -77.0690, name: 'JOHN F. KENNEDY — ARLINGTON CEMETERY, VIRGINIA' },
    'john f kennedy': { lat: 38.8783, lng: -77.0690, name: 'JOHN F. KENNEDY — ARLINGTON CEMETERY, VIRGINIA' },
    'mlk': { lat: 33.7547, lng: -84.3713, name: 'MARTIN LUTHER KING JR — EBENEZER BAPTIST, ATLANTA' },
    'martin luther king': { lat: 33.7547, lng: -84.3713, name: 'MARTIN LUTHER KING JR — EBENEZER BAPTIST, ATLANTA' },
    'nelson mandela': { lat: -33.8137, lng: 18.3662, name: 'NELSON MANDELA — ROBBEN ISLAND, CAPE TOWN' },
    'mandela': { lat: -33.8137, lng: 18.3662, name: 'NELSON MANDELA — ROBBEN ISLAND, CAPE TOWN' },
    'mahatma gandhi': { lat: 28.6406, lng: 77.2494, name: 'MAHATMA GANDHI — RAJ GHAT, NEW DELHI' },
    'gandhi': { lat: 28.6406, lng: 77.2494, name: 'MAHATMA GANDHI — RAJ GHAT, NEW DELHI' },
    'mao zedong': { lat: 39.9087, lng: 116.3913, name: 'MAO ZEDONG — MAUSOLEUM, TIANANMEN SQUARE, BEIJING' },
    'mao': { lat: 39.9087, lng: 116.3913, name: 'MAO ZEDONG — MAUSOLEUM, TIANANMEN SQUARE, BEIJING' },
    'ho chi minh': { lat: 21.0368, lng: 105.8346, name: 'HO CHI MINH — MAUSOLEUM, HANOI' },
    'lenin': { lat: 55.7537, lng: 37.6199, name: 'LENIN — MAUSOLEUM, RED SQUARE, MOSCOW' },
    'stalin': { lat: 42.0116, lng: 44.1200, name: 'STALIN — BIRTHPLACE MUSEUM, GORI, GEORGIA' },
    'genghis khan': { lat: 48.7657, lng: 109.0119, name: 'GENGHIS KHAN — BURKHAN KHALDUN, MONGOLIA' },
    'alexander the great': { lat: 40.7548, lng: 22.3505, name: 'ALEXANDER THE GREAT — PELLA, GREECE' },
    'julius caesar': { lat: 41.8925, lng: 12.4853, name: 'JULIUS CAESAR — ROMAN FORUM, ROME' },
    'cleopatra': { lat: 31.2001, lng: 29.9187, name: 'CLEOPATRA — ALEXANDRIA, EGYPT' },
    'tutankhamun': { lat: 25.7402, lng: 32.6014, name: 'TUTANKHAMUN — VALLEY OF THE KINGS, LUXOR' },
    'sitting bull': { lat: 46.0878, lng: -100.6307, name: 'SITTING BULL — FORT YATES, NORTH DAKOTA' },
    'geronimo': { lat: 34.7612, lng: -98.3959, name: 'GERONIMO — FORT SILL, OKLAHOMA' },
    'crazy horse': { lat: 43.8372, lng: -103.6242, name: 'CRAZY HORSE MEMORIAL — BLACK HILLS, SD' },
    'anne frank': { lat: 52.3752, lng: 4.8840, name: 'ANNE FRANK — ANNE FRANK HOUSE, AMSTERDAM' },
    'frida kahlo': { lat: 19.3547, lng: -99.1626, name: 'FRIDA KAHLO — CASA AZUL, COYOACÁN, MEXICO CITY' },
    'pablo picasso': { lat: 48.8597, lng: 2.3623, name: 'PABLO PICASSO — MUSÉE PICASSO, PARIS' },
    'salvador dali': { lat: 42.2681, lng: 2.9605, name: 'SALVADOR DALÍ — THEATRE-MUSEUM, FIGUERES, SPAIN' },
    'leonardo da vinci': { lat: 43.7834, lng: 10.9239, name: 'LEONARDO DA VINCI — BIRTHPLACE, VINCI, ITALY' },
    'da vinci': { lat: 43.7834, lng: 10.9239, name: 'LEONARDO DA VINCI — BIRTHPLACE, VINCI, ITALY' },
    'michelangelo': { lat: 41.9029, lng: 12.4545, name: 'MICHELANGELO — SISTINE CHAPEL, VATICAN CITY' },
    'beethoven': { lat: 50.7336, lng: 7.0982, name: 'LUDWIG VAN BEETHOVEN — BIRTHPLACE, BONN, GERMANY' },
    'mozart': { lat: 47.8003, lng: 13.0439, name: 'WOLFGANG AMADEUS MOZART — BIRTHPLACE, SALZBURG' },
    'bach': { lat: 51.3397, lng: 12.3731, name: 'JOHANN SEBASTIAN BACH — THOMASKIRCHE, LEIPZIG' },
    'bob marley': { lat: 18.0179, lng: -76.8099, name: 'BOB MARLEY — BOB MARLEY MUSEUM, KINGSTON, JAMAICA' },
    'jimi hendrix': { lat: 47.6062, lng: -122.3321, name: 'JIMI HENDRIX — MEMORIAL, SEATTLE' },
    'elvis presley': { lat: 35.0477, lng: -90.0260, name: 'ELVIS PRESLEY — GRACELAND, MEMPHIS TN' },
    'elvis': { lat: 35.0477, lng: -90.0260, name: 'ELVIS PRESLEY — GRACELAND, MEMPHIS TN' },
    'john lennon': { lat: 40.7758, lng: -73.9755, name: 'JOHN LENNON — STRAWBERRY FIELDS, CENTRAL PARK, NYC' },
    'freddie mercury': { lat: 46.4312, lng: 6.9107, name: 'FREDDIE MERCURY — STATUE, MONTREUX, SWITZERLAND' },
    'kurt cobain': { lat: 47.6062, lng: -122.3321, name: 'KURT COBAIN — SEATTLE, WASHINGTON' },
    'amy winehouse': { lat: 51.5392, lng: -0.1426, name: 'AMY WINEHOUSE — CAMDEN, LONDON' },
    'tupac': { lat: 36.1699, lng: -115.1398, name: 'TUPAC SHAKUR — LAS VEGAS (LAST LOCATION)' },
    '2pac': { lat: 36.1699, lng: -115.1398, name: 'TUPAC SHAKUR — LAS VEGAS (LAST LOCATION)' },
    'notorious big': { lat: 40.6782, lng: -73.9442, name: 'NOTORIOUS B.I.G. — BROOKLYN, NEW YORK' },
    'biggie': { lat: 40.6782, lng: -73.9442, name: 'NOTORIOUS B.I.G. — BROOKLYN, NEW YORK' },
    'marilyn monroe': { lat: 34.0578, lng: -118.4409, name: 'MARILYN MONROE — WESTWOOD MEMORIAL, LOS ANGELES' },
    'james dean': { lat: 40.4337, lng: -85.6492, name: 'JAMES DEAN — FAIRMOUNT, INDIANA' },
    'bruce lee': { lat: 47.6062, lng: -122.3321, name: 'BRUCE LEE — LAKE VIEW CEMETERY, SEATTLE' },
    'muhammad ali': { lat: 38.2527, lng: -85.7585, name: 'MUHAMMAD ALI — ALI CENTER, LOUISVILLE KY' },
    'pele': { lat: -23.9608, lng: -46.3253, name: 'PELÉ — SANTOS FC, SANTOS, BRAZIL' },
    'diego maradona': { lat: -34.6345, lng: -58.3631, name: 'DIEGO MARADONA — LA BOCA, BUENOS AIRES' },
    'maradona': { lat: -34.6345, lng: -58.3631, name: 'DIEGO MARADONA — LA BOCA, BUENOS AIRES' },
    'ayrton senna': { lat: 44.3439, lng: 11.7167, name: 'AYRTON SENNA — MEMORIAL, IMOLA, ITALY' },
    'michael schumacher': { lat: 46.4126, lng: 6.2395, name: 'MICHAEL SCHUMACHER — GLAND, SWITZERLAND' },
    'schumacher': { lat: 46.4126, lng: 6.2395, name: 'MICHAEL SCHUMACHER — GLAND, SWITZERLAND' },
    'kobe bryant': { lat: 34.0430, lng: -118.2673, name: 'KOBE BRYANT — CRYPTO.COM ARENA, LOS ANGELES' },
    'kobe': { lat: 34.0430, lng: -118.2673, name: 'KOBE BRYANT — CRYPTO.COM ARENA, LOS ANGELES' },
    'marie curie': { lat: 48.8462, lng: 2.3464, name: 'MARIE CURIE — PANTHÉON, PARIS' },
    'charles darwin': { lat: 51.3330, lng: 0.0511, name: 'CHARLES DARWIN — DOWN HOUSE, KENT, UK' },
    'isaac newton': { lat: 52.8083, lng: -0.6367, name: 'ISAAC NEWTON — WOOLSTHORPE MANOR, LINCOLNSHIRE' },
  };
  const knownMatch = KNOWN_TARGETS[query.toLowerCase().trim()];

  // Phase 1: SCANNING animation
  showScanPhase(hud, query);
  await delay(600);

  // Geocode the query
  updateScanStatus(hud, 'QUERYING ORBITAL DATABASE...');
  await delay(400);

  let lat: number | null = knownMatch?.lat ?? null;
  let lng: number | null = knownMatch?.lng ?? null;
  let resolvedName = knownMatch?.name ?? query.toUpperCase();

  // Try Google Geocoding (skip if known target)
  if (!knownMatch) try {
    const key = import.meta.env.VITE_GOOGLE_MAPS_API_KEY;
    const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(query)}&key=${key}`;
    const resp = await fetch(url);
    if (resp.ok) {
      const data = await resp.json() as {
        status: string;
        results: Array<{
          formatted_address: string;
          geometry: { location: { lat: number; lng: number } };
        }>;
      };

      if (data.status === 'OK' && data.results.length > 0) {
        const result = data.results[0];
        lat = result.geometry.location.lat;
        lng = result.geometry.location.lng;
        resolvedName = result.formatted_address.split(',')[0].toUpperCase();
      }
    }
  } catch {
    // Geocoding failed
  }

  if (lat == null || lng == null) {
    // Phase: TARGET NOT FOUND
    showFailPhase(hud, query);
    await delay(2000);
    destroySearchHUD(hud);
    return;
  }

  // Phase 2: TRIANGULATING
  updateScanStatus(hud, 'TRIANGULATING COORDINATES...');
  updateScanCoords(hud, lat, lng);
  await delay(500);

  // Phase 3: TARGET ACQUIRED
  updateScanStatus(hud, 'SIGNAL LOCK CONFIRMED');
  await delay(300);
  showAcquiredPhase(hud, resolvedName, lat, lng);
  await delay(1200);

  // Phase 4: Fly to target with dramatic overlay
  destroySearchHUD(hud);
  showTargetOverlay(resolvedName);

  // Determine fly height based on what it is
  const height = resolvedName.length > 20 ? 8000 : 5000;
  await flyToCoordinates(lat, lng, height);
  updateCurrentLabel(resolvedName);

  // Clear search field
  const input = document.getElementById('loc-search') as HTMLInputElement | null;
  if (input) input.value = '';

  // Fade out target overlay
  await delay(1500);
  fadeOutTargetOverlay();
}

// ── Search HUD (fullscreen overlay) ──

function createSearchHUD(): HTMLElement | null {
  if (!overlayEl) return null;

  const hud = document.createElement('div');
  hud.id = 'search-hud';
  hud.style.cssText = `
    position: fixed;
    inset: 0;
    z-index: 9000;
    pointer-events: none;
    display: flex;
    align-items: center;
    justify-content: center;
    font-family: var(--font-family-mono);
  `;
  document.body.appendChild(hud);
  return hud;
}

function showScanPhase(hud: HTMLElement, query: string): void {
  hud.innerHTML = `
    <div style="text-align: center; animation: searchFadeIn 0.3s ease-out;">
      <div id="scan-ring" style="
        width: 120px; height: 120px; margin: 0 auto 16px;
        border: 2px solid rgba(92, 184, 196, 0.3);
        border-top: 2px solid #5cb8c4;
        border-radius: 50%;
        animation: scanSpin 0.8s linear infinite;
      "></div>
      <div style="font-size: 13px; font-weight: bold; letter-spacing: 0.3em; color: #5cb8c4; margin-bottom: 8px; text-shadow: 0 0 10px rgba(92,184,196,0.5);">
        SCANNING
      </div>
      <div style="font-size: 16px; font-weight: bold; letter-spacing: 0.2em; color: #c8aa64; margin-bottom: 12px; text-shadow: 0 0 8px rgba(200,170,100,0.4);">
        "${query.toUpperCase()}"
      </div>
      <div id="scan-status" style="font-size: 10px; font-weight: bold; letter-spacing: 0.15em; color: rgba(200, 170, 100, 0.7);">
        INITIALIZING GEOSPATIAL SEARCH...
      </div>
      <div id="scan-coords" style="font-size: 10px; font-weight: bold; letter-spacing: 0.1em; color: rgba(92, 184, 196, 0.6); margin-top: 6px; height: 12px;">
      </div>
    </div>
  `;

  // Inject animations if not already present
  if (!document.getElementById('search-animations')) {
    const style = document.createElement('style');
    style.id = 'search-animations';
    style.textContent = `
      @keyframes scanSpin {
        to { transform: rotate(360deg); }
      }
      @keyframes searchFadeIn {
        from { opacity: 0; transform: scale(0.9); }
        to { opacity: 1; transform: scale(1); }
      }
      @keyframes targetPulse {
        0%, 100% { box-shadow: 0 0 20px rgba(0, 255, 136, 0.2), inset 0 0 20px rgba(0, 255, 136, 0.05); }
        50% { box-shadow: 0 0 40px rgba(0, 255, 136, 0.4), inset 0 0 40px rgba(0, 255, 136, 0.1); }
      }
      @keyframes lockOn {
        0% { transform: scale(2); opacity: 0; border-color: rgba(0, 255, 136, 0); }
        50% { border-color: rgba(0, 255, 136, 0.8); }
        100% { transform: scale(1); opacity: 1; border-color: rgba(0, 255, 136, 0.4); }
      }
      @keyframes crosshairH {
        0% { width: 200px; opacity: 0; }
        100% { width: 60px; opacity: 1; }
      }
      @keyframes crosshairV {
        0% { height: 200px; opacity: 0; }
        100% { height: 60px; opacity: 1; }
      }
      @keyframes glitchFlash {
        0% { opacity: 1; }
        10% { opacity: 0; }
        20% { opacity: 1; }
        30% { opacity: 0; transform: translateX(2px); }
        40% { opacity: 1; transform: translateX(-2px); }
        50% { opacity: 1; transform: translateX(0); }
        100% { opacity: 1; }
      }
      @keyframes targetFadeIn {
        from { opacity: 0; letter-spacing: 1em; }
        to { opacity: 1; letter-spacing: 0.3em; }
      }
    `;
    document.head.appendChild(style);
  }
}

function updateScanStatus(hud: HTMLElement, text: string): void {
  const el = hud.querySelector('#scan-status');
  if (el) el.textContent = text;
}

function updateScanCoords(hud: HTMLElement, lat: number, lng: number): void {
  const el = hud.querySelector('#scan-coords');
  if (el) el.textContent = `${lat.toFixed(5)}°N ${lng.toFixed(5)}°E`;
}

function showAcquiredPhase(hud: HTMLElement, name: string, lat: number, lng: number): void {
  hud.innerHTML = `
    <div style="text-align: center; animation: glitchFlash 0.4s ease-out;">
      <!-- Lock-on ring -->
      <div style="
        width: 120px; height: 120px; margin: 0 auto 16px;
        border: 2px solid rgba(0, 255, 136, 0.4);
        border-radius: 50%;
        animation: lockOn 0.5s ease-out, targetPulse 1.5s ease-in-out infinite 0.5s;
        display: flex; align-items: center; justify-content: center;
        position: relative;
      ">
        <!-- Crosshairs -->
        <div style="position: absolute; width: 60px; height: 1px; background: rgba(0, 255, 136, 0.5); animation: crosshairH 0.4s ease-out;"></div>
        <div style="position: absolute; width: 1px; height: 60px; background: rgba(0, 255, 136, 0.5); animation: crosshairV 0.4s ease-out;"></div>
        <div style="width: 8px; height: 8px; background: #00ff88; border-radius: 50; box-shadow: 0 0 12px #00ff88;"></div>
      </div>

      <div style="font-size: 14px; font-weight: bold; letter-spacing: 0.3em; color: #00ff88; margin-bottom: 6px; animation: targetFadeIn 0.5s ease-out; text-shadow: 0 0 12px rgba(0,255,136,0.6);">
        TARGET ACQUIRED
      </div>
      <div style="font-size: 20px; font-weight: bold; letter-spacing: 0.15em; color: #fff; margin-bottom: 8px; text-shadow: 0 0 15px rgba(0, 255, 136, 0.5);">
        ${name}
      </div>
      <div style="font-size: 11px; font-weight: bold; color: rgba(92, 184, 196, 0.8); letter-spacing: 0.1em;">
        ${lat.toFixed(5)}°N ${lng.toFixed(5)}°E
      </div>
      <div style="font-size: 9px; font-weight: bold; color: rgba(200, 170, 100, 0.6); letter-spacing: 0.15em; margin-top: 8px;">
        INITIATING APPROACH VECTOR...
      </div>
    </div>
  `;
}

function showFailPhase(hud: HTMLElement, query: string): void {
  hud.innerHTML = `
    <div style="text-align: center; animation: glitchFlash 0.3s ease-out;">
      <div style="
        width: 120px; height: 120px; margin: 0 auto 16px;
        border: 2px solid rgba(255, 0, 68, 0.4);
        border-radius: 50%;
        display: flex; align-items: center; justify-content: center;
      ">
        <div style="font-size: 36px; color: rgba(255, 0, 68, 0.7);">✕</div>
      </div>
      <div style="font-size: 14px; font-weight: bold; letter-spacing: 0.3em; color: #ff0044; margin-bottom: 6px; text-shadow: 0 0 10px rgba(255,0,68,0.5);">
        TARGET NOT FOUND
      </div>
      <div style="font-size: 12px; font-weight: bold; letter-spacing: 0.1em; color: rgba(200, 170, 100, 0.7);">
        "${query.toUpperCase()}" — NO MATCH IN DATABASE
      </div>
    </div>
  `;
}

function destroySearchHUD(hud: HTMLElement): void {
  hud.style.transition = 'opacity 0.3s';
  hud.style.opacity = '0';
  setTimeout(() => hud.remove(), 300);
}

// ── Target acquired overlay (persists during flight) ──

function showTargetOverlay(name: string): void {
  // Remove existing
  document.getElementById('target-overlay')?.remove();

  const overlay = document.createElement('div');
  overlay.id = 'target-overlay';
  overlay.style.cssText = `
    position: fixed;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    z-index: 8000;
    pointer-events: none;
    text-align: center;
  `;
  overlay.innerHTML = `
    <div style="
      font-family: var(--font-family-mono);
      font-size: 12px;
      font-weight: bold;
      letter-spacing: 0.25em;
      color: rgba(0, 255, 136, 0.8);
      margin-bottom: 4px;
      text-shadow: 0 0 8px rgba(0,255,136,0.4);
    ">NAVIGATING TO</div>
    <div style="
      font-family: var(--font-family-mono);
      font-size: 22px;
      font-weight: bold;
      letter-spacing: 0.2em;
      color: rgba(255, 255, 255, 0.95);
      text-shadow: 0 0 20px rgba(92, 184, 196, 0.5);
    ">${name}</div>
  `;
  document.body.appendChild(overlay);
}

function fadeOutTargetOverlay(): void {
  const overlay = document.getElementById('target-overlay');
  if (overlay) {
    overlay.style.transition = 'opacity 1s ease-out';
    overlay.style.opacity = '0';
    setTimeout(() => overlay.remove(), 1000);
  }
}

// ── Helpers ──

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function updatePillStates(container: HTMLElement, activePill: HTMLElement): void {
  container.querySelectorAll('.location-pill').forEach((p) => {
    p.classList.remove('active');
  });
  activePill.classList.add('active');
}

function updateCurrentLabel(name: string): void {
  const el = document.getElementById('loc-current');
  if (el) el.textContent = name;
}

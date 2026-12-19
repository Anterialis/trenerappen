# Trenerappen - prosjektoppsummering

Webapp for André, trener for et guttelag (barnefotball, cup). Holder styr på hvem som er på banen/benken, hvor lenge, og gir rettferdige bytter. Brukes på iPhone som PWA ("Legg til på Hjemskjerm"), live under kamp.

**Drift:** GitHub `Anterialis/trenerappen` (offentlig repo) → Netlify (auto-deploy ved push til `main`, `trenerappen.netlify.app`). Supabase for deling, historikk og kontoer. Arbeidsregler (versjon, sjekker, push) står i `CLAUDE.md`.

## Arkitektur (bevisste valg - respekter dem)

- **Ingen build, ingen npm, ingen bundler.** Statiske filer som Netlify serverer uendret. TypeScript/rammeverk er vurdert og avvist: feilene har vært CSS/arkitektur, ikke typer. I stedet `// @ts-check` + JSDoc i `app.js` (se `CLAUDE.md` for sjekken). Biblioteker ligger som enkeltfiler i `vendor/`, i fast versjon.
- **Vanlig JavaScript i ES5-stil, én IIFE.** Ingen `class`, moduler eller `async/await` (Supabase bruker `.then()`).
- **Tidsbasert state, ikke tellere.** Alle klokker lagrer `{baseElapsedMs, sinceTs}` og regner ut nåverdien ved hver tegning. Derfor overlever de at iOS fryser JS i bakgrunnen. Pause = flytt `sinceTs` inn i `baseElapsedMs` (`stopClockAt`). Delte tidsstempler bruker `nowTs()` (serverens tid), lokale (hjerteslag, utsettelser) `Date.now()`.
- **`localStorage` er primærlagring** (nøkkel `spillerbytte_v4`), lagret ved hver endring + hvert 8. sekund lokalt + når appen skjules. Endres formen på `state` uten bakoverkompatibilitet, bump `STORAGE_KEY`; ellers løses det i `normalizeState()`, som også er eneste port for data utenfra (id-er uten markup, ekte tall, hver spiller i nøyaktig én sone).
- **Endringer er operasjoner.** Alt som endrer kampen går gjennom `recordOp()`/`applyOp()`, så det kan spilles av på nytt oppå en nyere tilstand (se Delt økt). Ny mutasjon = ny `case` i `applyOp`, ikke direkte endring av `state`.
- **Fast telefonramme** (`#viewport-frame`/`#app`, 440×956): fyller skjermen på iPhone, letterboxet "telefon" på desktop. Siden skal ikke kunne scrolles (`touch-action:none` + `touchmove`-sperre, unntatt scrollbare elementer); høyden settes fra `visualViewport` (`applyRealViewportHeight`) pga. iOS-feil ved kaldstart. Begrunnelsene står som kommentarer i `style.css`.
- **`hidden`-fellen:** en klasse som setter `display` ubetinget slår `[hidden]`. Legg til `.klasse[hidden]{display:none}` ved alle nye elementer som veksles med `el.hidden`, og test begge tilstander.

## Filer

| Fil | Innhold |
|---|---|
| `index.html` | Markup: launcher, bane/benk, alle vinduer/modaler. |
| `style.css` | Grunn-CSS, og hele design A. |
| `designs.css` | Fellesdeler for nye komponenter (tokener `--ui-*`) og design B og C, valgt med `html[data-design]`. |
| `design-init.js` | Setter `data-design` før siden tegnes, så det ikke blinker. |
| `app.js` | All logikk (~10900 linjer), delt i seksjoner under. |
| `sw.js` | Service worker: appen kjører fra en lagret kopi per versjon, og en ny versjon venter til brukeren trykker «Oppdater nå». **`CACHE_NAME` og `APP_VERSION` i `sw.js` må følge `APP_VERSION` i `app.js`: uten endring her oppdager ingen telefon den nye versjonen** (`tests/` sjekker dette). Nye filer må inn i `APP_SHELL`. |
| `vendor/` | `supabase-2.118.0.min.js` og `qrcode-generator-2.0.4.js` (lastes først når QR vises). Oppdateres ved å bytte filen og navnet i `index.html`/`app.js` og `APP_SHELL`. |
| `_headers` | Content-Security-Policy m.m.: bare appens egne filer kan kjøres, data sendes bare til Supabase-prosjektet. Nye eksterne adresser må inn her. |
| `_redirects` | Holder dokumentasjon og SQL unna det offentlige nettstedet (hele mappa publiseres ellers). |
| `manifest.json`, `icon-*.png` | PWA. |
| `supabase/migrations/` | Skjemaet, se under. Kjøres for hånd eller med `supabase db query --linked -f fil`. Ikke `supabase db push`: historikken i databasen er ufullstendig (keepalive ble kjørt for hånd). |
| `tests/` | Testene (`npm test`). Egne avhengigheter, publiseres ikke. |
| `.github/workflows/keep-supabase-alive.yml` | Daglig: holder seg selv påslått, skriver til `keepalive`, sletter økter eldre enn 60 dager. Se Drift. |

**`app.js` i grove trekk:** konfig, `nowTs` og typedefs → state (`defaultState`, `normalizeState`, lagring) → synk (`pushRemoteState`, `sendRemoteState`, `reconcileWithServer`, `applyServerRow`, `mergeOntoServer`) → operasjoner (`applyOp`, `recordOp`, `setShared`) → konto/historikk/Mitt lag → tidsfunksjoner og rangering → angre → tegning (`renderField/Bench/All`, `updateTimersOnly`, `paintStint`) → trykk/dra/bytte → start/stopp og glemt kampslutt → innstillinger → mål, Kampslutt (`openEndSheet`, `endMatchPeriod`, `applyEndMatch`) → stripe, tips, alarmer, Neste bytte, bytteplan, cup, stall, deling, foreldrevisning, rapport, statistikk, design, modus, bruksanvisning, regler → `init()` med alle lyttere.

## State (`state`, versjonert i `STORAGE_KEY`)

`players[{id,name}]`, `onField[]`, `onBench[]`, `fieldTimers/benchTimers{id:{baseElapsedMs,sinceTs}}`, `cumulative{id:{fieldMs,benchMs}}` (total på tvers av kamper i økten), `periodStartCumulative` (baseline for "denne kampen"), `matchClock`, `globalRunning`, `matchDurationMs`, `defaultDurationMs` (byttetid), `swapTimeBasis` (hva byttetiden måler: `'bench'` ventetid eller `'field'` tid på banen; mangler = `'field'`), `fieldSize`, `hasKeeper`, `fieldSlotAssignment` (posisjon per plass), `goalLog`, `eventLog` (tidslinje), `swapCount`, `opponentName/Abbr`, `homeTeamName/Abbr`, `matchHistory` (kamper i økten), `halves`, `halfStage`, `planEnabled`, `cup`, `keeperMs`, `keeperNow`, innstillinger (`rankByCumulative`, `reorgUsesLastMatch`, `swapSuggestionBasis`, `swapSuggestionBenchMode`), deling (`shareEditable`, `sessionOwnerDeviceId`, `participants`, `sessionUid`), og `rev`, `opIds` (siste 300), `matchNo` (telles opp ved Kampslutt og Avslutt økten), `lastActivityAt`, `lastPlayAt`, `continueCount`.

Andre `localStorage`-nøkler: `*_session_code_v1`, `*_device_id_v1` (stabil enhets-id), `*_coach_defaults_v1`, `*_roster_v1` (stallen), `*_coinflip_colors_v1`, `*_wakelock_v1`, `*_design_v1`, `*_ui_mode_v1` (enkel/avansert), `*_rules_v1` (hvilke regelsett som vises, 11v11, årsklasse), `*_manual_hint_v1` (boblen «Ny her?» er sett), `*_sound_whistle_v1`, `*_sound_prewarn_v1`, `*_sound_swap_v1`, `*_server_rev_v1` (siste kjente rev på serveren, per kode), `*_tips_seen_v1`, `*_end_prefs_v1`, `*_keeper_history_v1`, `*_pending_ops_v1`, `*_history_queue_v1`, `*_clock_offset_v1`, `spillerbytte_last_alive` (hjerteslag).

## Funksjoner

**Bane og bytter**
- Fotballbane med utespillere; innbytterbenk under. 1-11 på banen. Fra 5 på banen har plassene faste posisjoner; en innbytter arver plassen (og keeperrollen) til den som går ut med en gang, også ved multiBytte, og to utespillere kan bytte plass. **Keeper:** NFF spiller 3v3 uten keeper, 5v5 og 7v7 med (4+1 og 6+1), og det er standard (`keeperDefaultFor`). Kan overstyres for laget og per økt. Økter fra før 2.4.0 har ikke `hasKeeper` og beholder formasjonen de startet med.
- **Bytte:** dra over en annen spiller, eller trykk én og så en i motsatt sone. «Slipp for å bytte»-kort mens du drar. **multiBytte** for flere samtidig.
- **Byttetid: ventetid eller tid på banen** (`swapLimits`). Byttetiden måler enten hvor lenge innbytteren har ventet eller hvor lenge utespilleren har spilt; den andre følger av den: tid på banen = ventetid × N / B (N roterer på banen uten keeper, B på benken). 1:30 ventetid er 4:30 på banen i 3v3 med én innbytter. Velges under Byttetid i øktvinduet og under «Byttetid måler» i lagets standarder (bare målet, med i-knapp som forklarer når hvert passer); bytte i øktvinduet regner om tallet, lagres i økten og huskes som lagets standard (`extras.swapTimeBasis`). Nye enheter starter på ventetid; lagrede standarder og økter fra før 2.6.0 beholder tid på banen.
- **Forslag ved ny økt** (`suggestedSwapSec`), oppdatert mens kamptid, format, mål og navn endres, til treneren endrer byttetiden selv: ventetid 2 min (kamp ≤ 10 min) eller 3 min, med én innbytter 1 og 1:30; tid på banen 3, 4 eller 5 min (kamp ≤ 10, ≤ 20, lengre). **Rutenett** (`SWAP_GRID`): 0:30–3:00 i halve minutter, 4–10 i hele, 12–30 i annethvert minutt; omregning lander på nærmeste.
- **Neste bytte** står alltid over benken med ett trykk for å utføre. Med ventetid: klart når den som har ventet lengst har ventet byttetiden; ut går den som har spilt mest blant dem som har stått minst like lenge. Med tid på banen: en utespiller har passert byttetiden *og* innbytteren har ventet sin del (byttetid × B / N, men aldri mer enn byttetiden, `gateMs`), så den som nettopp gikk ut ikke foreslås rett inn igjen. En medtrener på eldre versjon (før 2.6.0) leser byttetiden som tid på banen til telefonen er oppdatert. Ellers nedtelling til neste. Keeperen foreslås ikke. Ved likt velges én ut fra hvem som står likt og antall bytter (likt på alle telefoner i en delt økt), og den står til noen faktisk ikke lenger står likt (`nextSwapPick`). Følger bytteplanen hvis den er slått på. Tegnes på nytt ved hver endring (`renderAll`), også når klokka står. I design A er banneren dempet (svak grå-blå tone, liten mørk knapp) og får et grønt skjær når det er tid for bytte.
- **Bytteplan** (`computeRotationPlan`): hvem som går ut og inn resten av kampen, med forventet spilletid per spiller. Regnes på nytt fra stillingen nå, så den justerer seg. Følger samme rytme og sperre som Neste bytte. Første bytte kan være nå, deretter minst 30 s mellom.
- **Rettferdighetslinje:** «Størst forskjell 3:20» under Neste bytte, fra ett minutt.
- **Keeper-rotasjon:** tid i mål føres per spiller (på tvers av kamper på enheten), og Kampslutt/Bytteplan foreslår neste. «Sett i mål nå» i bytteplanen. Keeperen får ingen byttemerker, forvarsel, byttelyd eller rangeringstrekanter.
- **Spillerinfo** ved trykk: posisjon, spilletid og innbyttertid som K (denne kampen) og T (totalt). Virker også for lesere og foreldre.
- **Angre:** stripe i 5 sekunder etter hver handling (bare knappen fanger trykk, resten av stripen slipper fingeren gjennom), og ↩ øverst (20 trinn, kun lokalt). Gjelder bare kamptilstand, aldri innstillinger, eierskap eller motstander. Start/stopp og halvtid brukes også på snapshotene, så angre over en pause eller halvtid verken hopper i tid, starter klokka eller går tilbake til 1. omgang. Endret spillerliste og endringer fra andre enheter tømmer historikken; da skjules stripen, og Angre sier fra i stedet for å ikke gjøre noe.

**Tid**
- Stoppeklokke per spiller, kampklokke (fryser på kamptiden) med nedtelling/overtid ved siden av. Trykk på klokka: velg kamptid. Byttemerke oransje ved byttetid, pulserende ved 150 %, med lyd. Merke, forvarsel og byttelyd står på det byttetiden måler: utespilleren, eller innbytteren (ring/farget tid i design B og C) når ventetiden styrer.
- **Omganger:** med to omganger stopper klokka nøyaktig på halvtid (`checkMatchAlarms`), men aldri før siste handling (senkes kamptiden forbi halvtid, stopper den der den er). **Fløyte** ved halvtid og full tid, **forvarsel** 30 s før byttetid, **byttelyd** ved byttetid. Alle tre kan slås av per enhet; forvarsel og byttelyd høres én gang selv om flere spillere når tiden samtidig. iPhone må ha skjermen på; `audioSession` gjør at lyden går gjennom stillebryteren der det støttes.
- **Rangeringstrekanter** (rød ▲▲/▲ mest, blå ▼/▼▼ minst) etter denne kampen eller total, med buffer mot jevne tider.
- **Auto-pause** av en gående klokke etter 60 min uten hjerteslag. Hjerteslaget stemples når appen skjules, og et hjerteslag som selv ser et langt opphold kjører sjekkene i stedet for å viske ut hullet. Skjerm-våken per enhet.
- **Felles klokke:** avviket mot serveren måles fra svar med lav svartid og oppdateres ved over 500 ms.

**Mål og resultat**
- Hjemme-mål krever spiller, borte-mål er anonyme. Tallene ved klokka: trykk = legg til, langt trykk = fjern. Bekreftelse bare ved nytt mål innen 8 s; ellers Angre-stripen. Målmerke på spiller, målliste per spiller.
- **Kampslutt på ett ark** (`openEndSheet`): resultat, spilletid K/T, mål, neste keeper, to brytere (Lagre i Historikk, Sett de som spilte minst på banen først) og neste motstander. Én knapp. «Spilte minst først» setter den foreslåtte neste keeperen i mål (sendes med operasjonen, siden keeperhistorikken er lokal). Har den andre treneren tatt Kampslutt mens arket sto åpent, lukkes det med beskjed. Kan ikke angres (bevisst). Etterpå: stripe med «Se rapport». Valgene huskes.
- **Kampresultat:** score, mål, spilletid, antall bytter, tidslinje, og **Del rapport** (tekst og bilde via delearket, ellers kopi).
- **Avslutt økten:** full reset (eier, krever to trykk). **Til hjemskjermen** er ren navigasjon. **Forlat delt økt** kobler fra telefonen, og eieren kan der også velge **Slett økten for alle** (to trykk, se Delt økt).
- «Eksporter spillerdata»: kopierbar tekst.

**Cup:** navn, kampoppsett (klokkeslett, motstander), nedtelling til neste kamp over benken, forslag til motstander ved Kampslutt (første kamp i programmet som ikke er spilt, ikke første klokkeslett fram i tid: spilte kamper krysses av etter motstandernavn, og en kamp uten navn eller med annen skrivemåte krysser av den tidligste), spilte kamper og total spilletid gjennom dagen. Ligger i `state.cup`, under ⚙.

**Glemt kampslutt** (`forgottenMatchInfo`): kamptiden er ute og det har vært *kontinuerlig* stille i (1 + antall «Fortsett») × 20 % av kamplengden. Da vises arket «Har kampen sluttet?» (klokka går videre mens det står åpent):
- **Tilbakestill til kampslutt**: klokka og alles live-tider settes til det seneste av kamplengden og siste handling, klokka pauses, kan angres.
- **Fortsett**: neste spørsmål krever lenger stille tid; klokka lyser og en boble peker på den i 10 s.
- **Still manuelt**: «Trekk fra tid» eller «Sett klokka til», aldri lenger tilbake enn siste bytte (`maxTrimMs`). «Fjern dødtid siden siste handling» ligger i Korriger tid, og regner klokketid: står klokka, er det ingen dødtid å fjerne.
- Gammelt spørsmål etter 1 t uten aktivitet («avslutt perioden?») og 30 t («nullstill?») bruker samme mål; hvert kan komme én gang per innlasting. Endret kamptid teller som handling.

**Innstillinger**
- **Enkel og avansert modus** (per enhet, `*_ui_mode_v1`, bryter øverst i Innstillinger). `html[data-ui-mode="simple"]` skjuler alt med klassen `.adv-only` (CSS i `designs.css`): byttetid måler, keeper, Kampoppførsel, forvarsel, tilgang for andre, overfør økt-eier, bytteplan-, cup- og eksport-lenkene i ⚙. Kampskjermen, Kampslutt og Historikk er like i begge. Skjulte valg beholder verdien sin; hint-linjen nederst (`.simple-only`) sier hvor mange som avviker fra standard og har en knapp som slår på avansert. Første oppstart (`resolveUiMode`, før noe lagres): enheter med lagret kamp, standarder, stall eller økt får avansert, nye får enkel.
- *Hjemskjermen (Innstillinger):* modus, utseende (tre design), hjemmelag, lagets standarder (kamptid, hva byttetiden måler, kampformat 3, 5, 7, 9 eller 11, keeper, omganger), regler (eget format eller alle, og 11v11 av eller på), fast stall, Kampoppførsel, denne enheten (skjerm-våken, fløyte, forvarsel, byttelyd), bruksanvisning, logg ut, slett konto. Lagres lokalt, og i `team_settings` for innlogget konto.
- *Under kampen (⚙, «Denne kampen»):* lagnavn, spillere, byttetid, Kampoppførsel for økten, deling, Korriger tid, bytteplan, cup, eksport. Kamptid og kampformat kun ved oppsett av ny økt (kamptid også på klokka). Navn kan rettes på spillere på banen, men de kan ikke fjernes der. Bytteplan, cup og eksport vises ikke mens et nytt lag settes opp, og legger seg ellers oppå vinduet, så det som er skrevet inn består. Eier-valg er låst for andre.
- **Frammøte:** ved ny økt krysses stallen av med ett trykk, og laget står på banen fra start (de første i lista).
- **Kampoppførsel** = fire to-knapps-valg (venstre = kun aktuell kamp, høyre = alle kamper i økten).
- **Tips** første gang (`maybeTip`).
- **Bruksanvisning** (`#manualScreen`, `renderManual`, tekst i `MANUAL_*`): «Kom i gang» i fem steg, og alle valg i sammenleggbare grupper per skjerm. Viser valgene i brukerens modus, med «Vis alt» (avanserte merket). Symbolforklaringen bor her (`#manualSymbols`); «Symbolforklaring» i ⚙ åpner rett på den. Åpnes fra «Bruksanvisning · v2.5» nederst på hjemskjermen og fra Innstillinger. Nye enheter får boblen «Ny her? Kom i gang tar ett minutt» under lenken én gang.

**Launcher (hjemskjermen):** øverst appnavnet og lagnavnet (`#launcherTeam`, skjult til et lag er valgt), og to runde knapper: Innstillinger og Mitt lag. Så «Fortsett kampen» når en kamp finnes, den store flisen «Spill kamp» (`#launcherTile`), og radene Regler (blå), Myntkast og Historikk (kun innlogget). Nederst «Bruksanvisning · vX.Y» (versjonen åpner endringsloggen `VERSION_HISTORY`). Flisen åpner et kort over hele skjermen (`#launcherChoiceOverlay`): Fortsett / Ny økt / Bli med med kode. Nye funksjoner legges til som en ny rad.

**Regler** (`#rulesScreen`, `renderRules`, data i `RULES*`): åpner på kampformatet i økten, ellers lagets standard (`rulesOwnFormat`; 4v4 og 6v6 følger formatet over). Tre faner:
- *Banen:* stående bane i riktige mål (`rulesPitchSvg`) med merkelapper (`rulesPins`). Trykk viser regelen i kortet under og markerer sonen eller avstanden. Låst ball er tegnet som 4 m inn fra begge sider og en sirkel på midten.
- *Alle regler:* søk, nøkkeltall, regler i grupper, sammenligning av to formater, bakgrunn og lenke til NFF.
- *Trener:* sjekkliste før kamp (huskes bare til appen lukkes) og trenerens ansvar.
- 9v9 har to regelsett (12 og 13 år) og 11v11 tre (14 år, 15–17 år, voksne). Nøkkelen i `RULES[].x` er «format» eller «format:klasse».
- 11v11 er skjult fra start. Eget format vises alltid, uansett valg.
- Tekstene er korte og egne. NFFs regler kan ikke gjengis uten tillatelse, så hele regelverket ligger bak lenker til fotball.no (`RULES_LINKS`). Kildene og datoene står i koden; sjekk dem når NFF gir ut nye regler.

**Myntkast:** velg lagfarger (lagres lokalt, `spillerbytte_coinflip_colors_v1`), kast, se hvem som starter. Vinneren trekkes før animasjonen. Mynten tegnes med strålesporing i en WebGL-shader (`COIN3D_FS` i `app.js`, ingen bibliotek): preget gullmynt med drakten i emalje, kveldsarena med fire flomlys og myke skygger. Teksturen tegnes på et lerret ved oppstart. Den tegner bare mens skjermen er åpen, og senker oppløsningen selv på trege telefoner. Gnister og konfetti ligger på et eget 2D-lerret, og lyden lages med Web Audio. Uten WebGL, eller hvis grafikken ryker, brukes den gamle CSS-mynten (`#coinPanelFlip`) med samme flyt. Arenaen er mørk i alle designene (`.coin-3d` i `style.css`).

**Oppdatering/offline** (samme modell som Anestesiappen, `initAppUpdates`): appen starter alltid fra en komplett lagret kopi, så den er rask med dårlig dekning og virker uten nett. Ved oppstart, når den hentes frem, når nettet er tilbake og hvert 30. minutt mens den er synlig, ber den nettleseren se etter ny `sw.js`. En ny versjon lastes ned i bakgrunnen, og banneret «Versjon X er klar» med **Oppdater nå** og × vises nederst, men ikke mens klokka går på kampskjermen (da dekket det benken): det venter til klokka står. Etter «Oppdater nå» fra kampen kommer treneren rett tilbake til kampen. × spør igjen neste oppstart. Lukkes appen helt uten svar, tar nettleseren selv den nye versjonen i bruk ved neste åpning. «Se etter oppdatering» ligger i versjonsvinduet. Service workeren er av på localhost og lokalt nett, så endrede filer vises straks (`?sw=on` slår den på for å teste oppdateringen). Lokal kamp tegnes med en gang ved oppstart; serveren får maks 3 s (`afterSessionSync`).

## Design

Tre design under Innstillinger, per enhet (`*_design_v1`), byttes straks. Samme DOM og funksjoner: forskjellen er CSS, pluss at JS alltid setter `--stint`, `data-level` og `.level-tag` på spillerne. Telefoner som hadde et design som er fjernet (Natt, Oversikt), får Klassisk (`design-init.js` og `currentDesign`).
- **A Klassisk:** opprinnelig utseende (`style.css`, ingen overstyring).
- **B Moderne:** samme oppsett, mørke flater, strammere typografi, ring rundt spillerne.
- **C Stadion:** resultattavle over hele bredden, drakter i farge, navneskilt, knappene nederst.

B og C: ingen hvite flater, tilstand står også som tekst (BYTT, BYTT NÅ), kontrast minst 4,5:1 på tidene. Nye komponenter bruker `--ui-*`-tokener. `applyFieldDensity` leser padding og `--token-extra` fra `#field`, så designene kan flytte klokka.

**Statuslinjen:** innhold øverst (knapper, klokke, tekst) holder seg klar av statuslinjen, mens bakgrunnen går helt opp, så iOS kan tone innholdet ut bak den ved scrolling. Avstanden settes med `--top-clear` og `--top-clear-tight` (`style.css`); nytt innhold øverst skal bruke dem. På rotert telefon (landskap, høyde under 500 px) er begge 4 px, siden det ikke er statuslinje eller øy i den kanten. iPad og forhåndsvisningen på Mac beholder stående verdier.

**Små iPhoner på høykant (under 700 px):** banen tar 60-61 % av høyden i stedet for 68-71 %, så benken rommer en hel rad. «BYTT NÅ» står på én linje.

**Hjemskjermen på små flater:** alt har fast høyde unntatt den store flisen, som tar resten (minst 150 px). Derfor får alt plass uten scrolling, også på 320×568 med kamp i gang og innlogget. På rotert telefon ligger flisen til venstre i full høyde, og resten i en kolonne til høyre.

## Delt økt (Supabase `sessions`)

- Koden er nøkkelen: 6 tegn fra et alfabet uten 0/O/1/I/L, første tegn er en bokstav (de gamle tresifrede kodene er slettet). **Eier** = enheten som opprettet økten. Tilgang for andre: Redigering eller Kun les (`canEdit()`/`isMaster()`, håndheves i appen). En ny deling starter alltid som Kun les (`createNewSession`); eieren velger Redigering for medtreneren.
- **Tilgang går gjennom databasefunksjoner:** `create_session`, `get_session`, `update_session`, `get_session_view`. Finnes de ikke (steg 1 ikke kjørt: PGRST202/42883) brukes tabellen direkte som før (`rpcAvailable`), så app og database kan oppdateres i vilkårlig rekkefølge. En 404 uten databasens egen kode, eller et svar som ikke er en liste, er noe annet enn databasen (wifi-portal): da skjer ingenting.
- **Skriving er betinget:** serveren tar bare imot en `rev` strengt høyere enn radens. Hver skriving sendes som `serverRev + 1` (siste rev enheten vet ligger på serveren, `*_server_rev_v1`), så den lander bare hvis ingen andre har skrevet siden: i praksis compare-and-swap uten endring i databasen. Før 2.5.0 økte `rev` ved hvert forsøk, også uten nett, og en telefon som hadde vært offline skrev over den andre treneren. Ingenting skrives uten at noe er endret (`remoteDirty`); mislykket skriving prøves igjen av hjerteslaget.
- **Først lese, så bestemme:** etter (gjen)tilkobling, når nettet er tilbake, når appen kommer i forgrunnen, ved ping og jevnlig (30 s, 10 s uten kanal) kjører `reconcileWithServer()`. Gjelder også lesere.
- **To trenere samtidig fletter:** avvises en skriving, hentes raden og egne ubekreftede operasjoner (`pendingOps`) spilles av oppå (`mergeOntoServer`), så begge byttene overlever. `opIds` hindrer dobbel avspilling. Hver operasjon har kampnummeret (`op.m`); en operasjon fra en kamp som er avsluttet siden spilles ikke av (unntatt lagoppstilling, innstillinger og deltakere), og treneren får beskjed; av en innstillingsendring derfra brukes bare det som gjelder på tvers av kamper (ikke motstander eller «Fortsett»-telling). En start/stopp som spilles av etter et senere bytte gjelder fra byttet, og et bytte kan ikke begynne før spillerens forrige økt (`notBeforeStint`), så bane + benk alltid er lik kampklokka. Et bytte som ikke lenger er mulig (den andre flyttet spilleren), forkastes med beskjed. Kampslutt på begge gir én kamp og samme historikk-id (`uuidFrom`), altså én rad. Det som ikke er en operasjon (angre): serveren vinner og treneren får beskjed. At noe slikt er usendt huskes i `*_plain_edit_v1`, så det overlever en omstart uten nett.
- **Ping:** en trigger sender bare `{rev, origin}` over Realtime Broadcast (`session-KODE`, `view-LESEKODE`), aldri navn. Mottakeren henter raden. Uten steg 1: `postgres_changes` som før.
- **Gjenbrukt kode:** `sessionUid` avslører at raden er en annen økt; enheten kobler da fra. Ingen skriving før raden er sammenlignet (`sessionVerified`).
- **Fjernoppdatering under dra** venter til fingeren slippes (`pendingRemoteRow`).
- **Forlate og eierskap:** den som forlater tas ut av deltakerlista (operasjonen `leave`), og eierskapet går til den som har vært med lengst. Er ingen andre med, står økten uten eier til neste trener blir med og tar over. Gjelder også når eieren blir med i en annen økt. Det som ikke er bekreftet, sendes ferdig i bakgrunnen (`deliverLeaving`), og ligger i `*_leaving_v1` til serveren har bekreftet (maks 7 dager), så det gjelder også når eieren forlater uten nett og lukker appen.
- **Slette** (`eraseSession`, bare eier): raden byttes ut med `{deleted:true, rev}`, så alle navn er borte fra serveren med en gang, og koden og foreldrelenken slutter å virke. De andre beholder kampen på egen telefon og får beskjed. Den tomme raden ryddes etter 60 dager. Telefonen kobles ikke fra før serveren har bekreftet. Slås delingen av igjen før økten er ferdig opprettet, slettes den på samme måte.
- **Tekst renses** (`cleanDeep`) før sending: databasen avviser hele økten hvis en emoji er kuttet i to.
- **Kun les** stoppes i `recordOp` (`denyEdit`), ikke bare på knappene: et vindu kan ha stått åpent da eieren låste.
- **Bli med:** ligger det en kamp på enheten, vises hva økten inneholder og det må bekreftes. Koden sendes av seg selv ved 3 siffer eller 6 tegn.
- **Del-arket:** kode, lenke og QR for medtrener (`?okt=KODE`), bare når økten står på Redigering (i Kun les vises bare foreldrelenken). Lenken åpner nettleseren, som har et annet lager enn appen på hjemskjermen, derfor vises også koden.
- **Foreldrevisning** (`?se=LESEKODE`): egen lesekode som aldri kan skrive, uten enhets-id-er, ingen knapper, ingen lagring (`spectatorCode`). Rører ikke en kamp som ligger på telefonen.

## Kontoer og historikk

- **Mitt lag:** e-post/passord via Supabase Auth. Innlogget konto synkroniserer standardverdiene til `team_settings`, og stall/omganger/keeper og byttetid med `swapTimeBasis` til `extras` (skrives også rett etter at raden er laget) (eget kall, så en manglende kolonne aldri velter lagringen). **Glemt passord** (krever riktig Site URL/Redirect URL og e-postoppsett i Supabase) og **Slett konto** (`delete_my_account`).
- **Historikk** (delt, varig): ferdige kamper lagres til `match_history` (motstander, resultat, mål, spilletid og mål per spiller; navn lagres som tekst). Raden legges i `*_history_queue_v1` før den sendes og fjernes når serveren har bekreftet (et svar som aldri kommer gir opp etter 20 s), så den overlever at appen drepes; id fra klienten hindrer dobbeltlagring. T (`totalMs`) sendes ikke. Alle kan *legge til*; **kun admin kan lese, endre og slette** (RLS mot `admins`). Admin kan dele en kamp med innloggede i et antall dager (`visible_until`). **Statistikk** (spilletid og mål per spiller, eksport) regnes av det brukeren kan lese, altså i praksis bare admin.

### Databasen

`sessions`: `code` (pk), `data` jsonb, `origin`, `updated_at`, `view_code`. `match_history`: `id`, `ended_at`, `opponent_name/abbr`, `home/away_score`, `players`, `goals` (jsonb), `visible_until`, `origin`, `created_at`. `team_settings`: per konto, med `extras` jsonb. `admins`: `user_id`. `keepalive`: én rad.

RLS slik den faktisk er (sjekket mot produksjon 4. november 2026):
- `admins`: «Users can check their own admin status», select for `authenticated` der `auth.uid() = user_id`. Admin-kontoer legges inn for hånd.
- `match_history`: Admin select/update/delete (`exists` i `admins`), Public insert, og select for `authenticated` på delte kamper.
- `team_settings`: bare egen rad.
- `keepalive`: åpen (ingen persondata).
- `sessions`: ingen direkte tilgang for `anon`/`authenticated`, ingen policyer og ikke i `supabase_realtime`. All tilgang går gjennom funksjonene, og krever at man kjenner koden.

**Personvern i to steg** (`supabase/migrations/`, nøyaktig denne rekkefølgen):
1. `..._personvern_steg1_rpc.sql`: **kjørt i produksjon 4. november 2026.** Bare tillegg: funksjoner, `view_code`, `extras`, ping-trigger, størrelsesgrense på `match_history`. Gamle telefoner virker som før.
2. `..._personvern_steg2_las.sql`: **kjørt i produksjon 5. november 2026.** Fjernet all direkte tilgang til `sessions`, tok tabellen ut av Realtime og slettet de tresifrede øktene. Deling mellom to telefoner og foreldrevisning er bekreftet med `tests/e2e.prod.js` etterpå.

**Når en ny kolonne tas i bruk i `app.js`:** legg den i en migrasjon *og* kjør den samtidig (en insert med ukjent kolonne feiler hele raden; slik ble ingen kamp lagret til historikk i en periode). Nye lagvalg legges i `extras`, ikke som kolonner.

## Drift

- **Keep-alive:** GitHub slår av planlagte jobber etter 60 dager uten aktivitet i repoet. Jobben kaller derfor «enable»-endepunktet for seg selv hver dag, uten commit (en commit gir en Netlify-deploy). At dette faktisk nullstiller 60-dagersklokka kan ikke testes før det har gått 60 dager, så cron-job.org pinger i tillegg (man og tor 06.00) `rest/v1/keepalive?select=id&limit=1&apikey=…`. Pek den aldri mot `sessions`: den er stengt og gir 401.
- **Rydding:** `cleanup_old_sessions` sletter økter uten endring på 60 dager.

## Kjente begrensninger

- Delt økt: et mål eller bytte gjort uten nett i en kamp den andre treneren har avsluttet, forkastes (med beskjed) i stedet for å legges i den ferdige kampen. En eier som mister telefonen kan ikke erstattes: de andre forlater og deler på nytt (kampen følger med). Keepertid huskes på navn, så å rette et navn nullstiller den.
- Tilgang til en økt krever bare koden: den som har medtrenerkoden kan skrive, også om økten står på Kun les. Foreldrelenken er den reelle lesetilgangen.
- Testet med mock, med ekte SDK, i WebKit og Chromium, og ende til ende mot ekte Supabase og Realtime (to enheter og en forelder). Ikke på fysisk iPhone.
- Fløyte og forvarsel krever at skjermen er på. Ingen push-varsler.
- Foretrukne posisjoner per spiller og splash-screens for PWA er ikke bygget.

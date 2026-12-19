#!/bin/bash
# SessionStart-hook: henter siste versjon fra GitHub når en økt starter.
# Brukeren jobber på både PC og Mac. Skriptet spoler bare fram (--ff-only): det overskriver
# aldri lokale endringer, slår aldri sammen og pusher aldri. Det som skrives ut, leses av Claude.
# Samme fil ligger i alle prosjektene. Avslutter alltid med 0, så økten starter uansett.

cd "${CLAUDE_PROJECT_DIR:-.}" 2>/dev/null || exit 0
git rev-parse --git-dir >/dev/null 2>&1 || exit 0

# Aldri spør om passord, og gi opp hvis nettet står stille.
export GIT_TERMINAL_PROMPT=0 GCM_INTERACTIVE=never
export GIT_HTTP_LOW_SPEED_LIMIT=1000 GIT_HTTP_LOW_SPEED_TIME=10

gren=$(git symbolic-ref --quiet --short HEAD) || {
  echo "GIT-SYNK: ikke på noen gren, så ingenting er hentet. Si fra til brukeren før du endrer kode."
  exit 0
}
git rev-parse --verify --quiet '@{u}' >/dev/null || {
  echo "GIT-SYNK: grenen $gren følger ingen gren på GitHub, så ingenting er hentet."
  exit 0
}
if ! feil=$(git fetch --quiet 2>&1); then
  echo "GIT-SYNK: FIKK IKKE KONTAKT MED GITHUB. Koden her kan være gammel. Si fra til brukeren, og prøv git fetch på nytt før du endrer kode."
  echo "$feil" | tail -n 2
  exit 0
fi


# Filer som bare har andre linjeskift (Windows/Mac), men samme innhold, regnes som endret og stopper
# hentingen. Oppdater gits oversikt for dem. Innholdet er identisk, så ingenting går tapt.
git -c core.quotePath=false diff-files --name-only -z 2>/dev/null | while IFS= read -r -d '' fil; do
  [ -f "$fil" ] && [ "$(git hash-object -- "$fil" 2>/dev/null)" = "$(git rev-parse ":$fil" 2>/dev/null)" ] && git add -- "$fil" 2>/dev/null
done

bak=$(git rev-list --count 'HEAD..@{u}')
foran=$(git rev-list --count '@{u}..HEAD')
lokale=$(git status --porcelain | wc -l | tr -d ' ')
rest=""
[ "$foran" -gt 0 ] && rest="$rest $foran commits er ikke pushet."
[ "$lokale" -gt 0 ] && rest="$rest $lokale filer har endringer som ikke er committet."

if [ "$bak" -eq 0 ]; then
  echo "GIT-SYNK: $gren har alt som ligger på GitHub.$rest"
  exit 0
fi

gammel=$(git rev-parse HEAD)
if feil=$(git merge --ff-only --quiet '@{u}' 2>&1); then
  echo "GIT-SYNK: hentet $bak nye commits til $gren.$rest Se hva de endrer før du svarer eller endrer kode:"
  git log --oneline -n 20 "$gammel..HEAD"
  endret=$(git diff --name-only "$gammel" HEAD)
  echo "$endret" | grep -qx 'CLAUDE.md' && echo "CLAUDE.md er endret: les den på nytt, den du har i minnet kan være den gamle."
  echo "$endret" | grep -q 'package-lock.json$\|bun.lock$' && echo "Pakkelåsen er endret: installer pakkene på nytt før bygg og tester."
else
  echo "GIT-SYNK: $gren LIGGER $bak COMMITS BAK GITHUB, OG KUNNE IKKE OPPDATERES.$rest Ingenting er endret. Si fra til brukeren og avklar før du endrer kode. Ikke forkast lokale endringer."
  echo "$feil" | head -n 6
fi
exit 0

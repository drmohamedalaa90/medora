// code, name, city, country, lat, lng, time zone
export const AIRPORTS = `SPX|Sphinx International Airport|Giza|Egypt|30.1097|30.8944|Africa/Cairo
CAI|Cairo International Airport|Cairo|Egypt|30.1219|31.4056|Africa/Cairo
HBE|Borg El Arab International Airport|Alexandria|Egypt|30.9177|29.6964|Africa/Cairo
HRG|Hurghada International Airport|Hurghada|Egypt|27.1783|33.7994|Africa/Cairo
BUD|Budapest Ferenc Liszt International Airport|Budapest|Hungary|47.4394|19.2619|Europe/Budapest
ZAG|Zagreb Airport|Zagreb|Croatia|45.7429|16.0688|Europe/Zagreb
BTS|Bratislava Airport|Bratislava|Slovakia|48.1700|17.2128|Europe/Bratislava
VIE|Vienna International Airport|Vienna|Austria|48.1103|16.5697|Europe/Vienna
ATH|Athens International Airport|Athens|Greece|37.9364|23.9472|Europe/Athens
SKG|Thessaloniki Airport|Thessaloniki|Greece|40.5197|22.9709|Europe/Athens
FCO|Rome Fiumicino Airport|Rome|Italy|41.8003|12.2389|Europe/Rome
CIA|Rome Ciampino Airport|Rome|Italy|41.7994|12.5949|Europe/Rome
MXP|Milan Malpensa Airport|Milan|Italy|45.6306|8.7281|Europe/Rome
BGY|Milan Bergamo Airport|Bergamo|Italy|45.6739|9.7042|Europe/Rome
VCE|Venice Marco Polo Airport|Venice|Italy|45.5053|12.3519|Europe/Rome
NAP|Naples International Airport|Naples|Italy|40.8860|14.2908|Europe/Rome
BLQ|Bologna Airport|Bologna|Italy|44.5354|11.2887|Europe/Rome
MAD|Madrid Barajas Airport|Madrid|Spain|40.4983|-3.5676|Europe/Madrid
BCN|Barcelona El Prat Airport|Barcelona|Spain|41.2974|2.0833|Europe/Madrid
AGP|Málaga Airport|Málaga|Spain|36.6749|-4.4991|Europe/Madrid
SVQ|Seville Airport|Seville|Spain|37.4180|-5.8931|Europe/Madrid
VLC|Valencia Airport|Valencia|Spain|39.4893|-0.4816|Europe/Madrid
LIS|Lisbon Airport|Lisbon|Portugal|38.7742|-9.1342|Europe/Lisbon
CDG|Paris Charles de Gaulle Airport|Paris|France|49.0097|2.5479|Europe/Paris
ORY|Paris Orly Airport|Paris|France|48.7262|2.3652|Europe/Paris
NCE|Nice Côte d'Azur Airport|Nice|France|43.6584|7.2159|Europe/Paris
LHR|London Heathrow Airport|London|United Kingdom|51.4700|-0.4543|Europe/London
LGW|London Gatwick Airport|London|United Kingdom|51.1537|-0.1821|Europe/London
LTN|London Luton Airport|London|United Kingdom|51.8747|-0.3683|Europe/London
STN|London Stansted Airport|London|United Kingdom|51.8860|0.2389|Europe/London
AMS|Amsterdam Schiphol Airport|Amsterdam|Netherlands|52.3105|4.7683|Europe/Amsterdam
BRU|Brussels Airport|Brussels|Belgium|50.9014|4.4844|Europe/Brussels
FRA|Frankfurt Airport|Frankfurt|Germany|50.0379|8.5622|Europe/Berlin
MUC|Munich Airport|Munich|Germany|48.3537|11.7750|Europe/Berlin
BER|Berlin Brandenburg Airport|Berlin|Germany|52.3667|13.5033|Europe/Berlin
PRG|Prague Airport|Prague|Czechia|50.1008|14.2600|Europe/Prague
WAW|Warsaw Chopin Airport|Warsaw|Poland|52.1657|20.9671|Europe/Warsaw
KRK|Kraków Airport|Kraków|Poland|50.0777|19.7848|Europe/Warsaw
ZRH|Zurich Airport|Zurich|Switzerland|47.4582|8.5555|Europe/Zurich
GVA|Geneva Airport|Geneva|Switzerland|46.2381|6.1090|Europe/Zurich
CPH|Copenhagen Airport|Copenhagen|Denmark|55.6180|12.6508|Europe/Copenhagen
OTP|Bucharest Otopeni Airport|Bucharest|Romania|44.5711|26.0850|Europe/Bucharest
SOF|Sofia Airport|Sofia|Bulgaria|42.6952|23.4062|Europe/Sofia
IST|Istanbul Airport|Istanbul|Türkiye|41.2753|28.7519|Europe/Istanbul
SAW|Istanbul Sabiha Gökçen Airport|Istanbul|Türkiye|40.8986|29.3092|Europe/Istanbul`
  .split('\n').map(l => { const [code, name, city, country, lat, lng, tz] = l.split('|'); return { code, name, city, country, lat: +lat, lng: +lng, tz }; });

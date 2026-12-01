// The ranges' names, drawn by hand as on a paper map: each along its main ridge (fixed: nothing is worked out on
// the phone, so a name never moves with the map). Far out the mountains' own name; closer in a range's name shows
// from the zoom its name fits its ridge; at 10.2–10.8 they fade (the trails then). A range not here (another
// region) is named closer in, wherever its name fits; null: not named (a valley).
// The peaks named on the far map besides the Korona Gór Polski ones (core/badges.js KGP): the highest or best
// known of the ranges over the border. [name, lon, lat, m]
export const FAR_PEAKS = [
  ["Praděd", 17.231, 50.083, 1491],
  ["Smrk", 15.2731, 50.8891, 1124],
  ["Velká Deštná", 16.3975, 50.3012, 1116],
  ["Ještěd", 14.9847, 50.7327, 1012],
  ["Luž", 14.6469, 50.8489, 793],
];
// The arcs, west to east (the text reads along it): [zoom from
// which shown (the name fits the arc and crosses no bigger range's name nor a city's dot; the arc moved a little off
// the ridge where its name crosses fewer towns' names and peaks: tools/qa/range_arcs/fit.py), name, points,
// the name's width in capitals, in ems of the map's font (Liberation Serif Bold Italic)].
export const RANGE_ARCS = {
  // Sudety
  "kralicka-brazda": null,
  "gory-luzyckie": [7.2, "Góry Łużyckie", [[14.36, 50.821], [14.555, 50.86], [14.763, 50.853], [14.919, 50.847]], 7.86],
  "jested": [8.6, "Grzbiet Jeszczedu", [[14.781, 50.78], [14.871, 50.74], [14.941, 50.705], [15.041, 50.65]], 10.31],
  "gory-izerskie": [7.7, "Góry Izerskie", [[15.018, 50.796], [15.158, 50.831], [15.298, 50.841], [15.428, 50.836]], 7.53],
  "karkonosze": [7.2, "Karkonosze", [[15.486, 50.821], [15.635, 50.781], [15.796, 50.735], [15.98, 50.694]], 6.67],
  "rudawy-janowickie": [9.4, "Rudawy Janowickie", [[15.974, 50.909], [16.009, 50.849], [16.044, 50.789]], 10.68],
  "gory-kaczawskie": [7.4, "Góry Kaczawskie", [[15.719, 51.002], [15.927, 50.969], [16.122, 50.937], [16.278, 50.891]], 9.27],
  "pogorze-kaczawskie": [7.3, "Pogórze Kaczawskie", [[15.458, 51.044], [15.718, 51.077], [16.004, 51.077], [16.251, 51.044]], 11.33],
  "gory-walbrzyskie": [8.3, "Góry Wałbrzyskie", [[16.093, 50.844], [16.22, 50.804], [16.335, 50.769], [16.438, 50.74]], 9.83],
  "gory-kamienne": [7.9, "Góry Kamienne", [[15.943, 50.666], [16.081, 50.637], [16.219, 50.614], [16.357, 50.574]], 8.31],
  "gory-sowie": [7.2, "Góry Sowie", [[16.395, 50.751], [16.512, 50.68], [16.629, 50.608], [16.746, 50.543]], 6.14],
  "gory-bardzkie": [8.2, "Góry Bardzkie", [[16.604, 50.548], [16.669, 50.489], [16.734, 50.437], [16.799, 50.385]], 7.97],
  "gory-stolowe": [7.9, "Góry Stołowe", [[16.14, 50.507], [16.257, 50.481], [16.374, 50.462], [16.491, 50.429]], 7.68],
  "gory-orlickie": [7.4, "Góry Orlickie", [[16.211, 50.393], [16.302, 50.302], [16.393, 50.217], [16.484, 50.133]], 7.70],
  "gory-bystrzyckie": [7.9, "Góry Bystrzyckie", [[16.39, 50.405], [16.455, 50.314], [16.52, 50.223], [16.585, 50.132]], 9.64],
  "snieznik": [8.7, "Masyw Śnieżnika", [[16.647, 50.2], [16.737, 50.185], [16.827, 50.17], [16.937, 50.165]], 9.23],
  "gory-zlote": [7.2, "Góry Złote", [[16.914, 50.452], [16.992, 50.361], [17.057, 50.283], [17.122, 50.205]], 6.14],
  "hruby-jesenik": [8.2, "Wysoki Jesionik", [[17.039, 50.133], [17.129, 50.063], [17.209, 50.013], [17.289, 49.943]], 8.70],
  "gory-opawskie": [7.8, "Góry Opawskie", [[17.257, 50.364], [17.374, 50.318], [17.478, 50.279], [17.595, 50.234]], 7.92],
  "masyw-slezy": [8.8, "Masyw Ślęży", [[16.618, 50.872], [16.709, 50.865], [16.813, 50.852]], 6.90],
  // Karpaty
  "beskid-slaski": [8.3, "Beskid Śląski", [[18.871, 49.717], [18.941, 49.637], [19.011, 49.577], [19.051, 49.517]], 7.36],
  "beskid-zywiecki": [7.2, "Beskid Żywiecki", [[18.891, 49.422], [19.121, 49.48], [19.316, 49.537], [19.546, 49.583]], 8.81],
  "beskid-maly": [7.4, "Beskid Mały", [[19.108, 49.775], [19.28, 49.786], [19.453, 49.775], [19.591, 49.752]], 6.70],
  "beskid-makowski": [8.0, "Beskid Makowski", [[19.584, 49.732], [19.791, 49.767], [20.021, 49.79]], 9.37],
  "beskid-wyspowy": [7.2, "Beskid Wyspowy", [[19.964, 49.719], [20.185, 49.732], [20.419, 49.732], [20.64, 49.719]], 8.79],
  "gorce": [7.2, "Gorce", [[20.037, 49.612], [20.167, 49.582], [20.307, 49.557], [20.437, 49.542]], 3.45],
  "beskid-sadecki": [7.5, "Beskid Sądecki", [[20.415, 49.496], [20.576, 49.484], [20.76, 49.456], [20.921, 49.427]], 8.25],
  "beskid-niski": [7.2, "Beskid Niski", [[21.1, 49.47], [21.45, 49.475], [21.8, 49.44], [22.05, 49.4]], 6.64],
  "bieszczady": [7.2, "Bieszczady", [[22.091, 49.334], [22.416, 49.217], [22.676, 49.126], [22.936, 49.048]], 6.17],
  "tatry-zachodnie": [8.2, "Tatry Zachodnie", [[19.564, 49.199], [19.759, 49.212], [19.954, 49.206]], 9.20],
  "tatry-wysokie": [8.5, "Tatry Wysokie", [[20.026, 49.212], [20.164, 49.2], [20.313, 49.189]], 7.73],
  "podhale": [7.2, "Podhale", [[19.845, 49.361], [20.025, 49.391], [20.195, 49.401]], 4.78],
  "pieniny": [7.8, "Pieniny", [[20.22, 49.384], [20.33, 49.379], [20.45, 49.364]], 4.11],
  "mala-fatra": [7.2, "Mała Fatra", [[18.663, 48.984], [18.812, 49.122], [18.95, 49.203], [19.088, 49.214]], 6.16],
  "velka-fatra": [7.6, "Wielka Fatra", [[18.975, 48.807], [19.04, 48.963], [19.105, 49.093]], 7.22],
  "nizne-tatry": [7.2, "Niżne Tatry", [[19.356, 48.97], [19.656, 48.97], [19.956, 48.94], [20.156, 48.92]], 6.40],
  "slovensky-raj": [8.3, "Słowacki Raj", [[20.311, 48.919], [20.441, 48.893], [20.571, 48.88]], 7.18],
  // Góry Świętokrzyskie
  "lysogory": [7.2, "Łysogóry", [[20.799, 50.974], [20.971, 50.928], [21.144, 50.893]], 5.20],
};
// the mountains' own names far out, along the whole chain: [name, points, width (ems), shown with this range, gone
// at this zoom (before its ranges come in)]
export const RANGE_EXTRA_ARCS = [
  ["Sudety", [[15.3, 50.84], [16.25, 50.63], [17.2, 50.28]], 3.89, "karkonosze", 7.05],
  ["Tatry", [[19.68, 49.225], [19.98, 49.215], [20.27, 49.185]], 3.04, "tatry-wysokie", 8.2],
];

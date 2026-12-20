// Real approximate locations (WGS84) and summit heights. World positions are derived from the terrain header.

export interface Place {
  id: string;
  name: string;
  nameNe: string;
  lon: number;
  lat: number;
  /** Displayed height in metres (true summit height, not the smoothed terrain value). */
  height: number;
  kind: "himal" | "landmark";
  fact: string;
  factNe: string;
}

export const HIMALS: Place[] = [
  { id: "everest", name: "Sagarmatha (Everest)", nameNe: "सगरमाथा", lon: 86.925, lat: 27.9881, height: 8849, kind: "himal",
    fact: "The highest mountain on Earth. First summited in 1953 by Tenzing Norgay Sherpa and Edmund Hillary. Sagarmatha means 'forehead of the sky'.",
    factNe: "पृथ्वीको सबैभन्दा अग्लो हिमाल। सन् १९५३ मा तेन्जिङ नोर्गे शेर्पा र एडमन्ड हिलारीले पहिलो पटक आरोहण गरे।" },
  { id: "kanchenjunga", name: "Kanchenjunga", nameNe: "कञ्चनजङ्घा", lon: 88.1475, lat: 27.7025, height: 8586, kind: "himal",
    fact: "Third highest in the world, on the Nepal–Sikkim border. Its name means 'five treasures of the snow'.",
    factNe: "विश्वको तेस्रो अग्लो हिमाल, नेपाल–सिक्किम सिमानामा। नामको अर्थ 'हिउँका पाँच खजाना'।" },
  { id: "lhotse", name: "Lhotse", nameNe: "ल्होत्से", lon: 86.9333, lat: 27.9617, height: 8516, kind: "himal",
    fact: "Fourth highest. Joined to Everest by the South Col; its name means 'south peak'.",
    factNe: "विश्वको चौथो अग्लो हिमाल, साउथ कोलबाट सगरमाथासँग जोडिएको।" },
  { id: "makalu", name: "Makalu", nameNe: "मकालु", lon: 87.0889, lat: 27.8897, height: 8485, kind: "himal",
    fact: "Fifth highest. A striking four-sided pyramid 19 km south-east of Everest.",
    factNe: "विश्वको पाँचौं अग्लो हिमाल, चार पाटे पिरामिड आकारको।" },
  { id: "chooyu", name: "Cho Oyu", nameNe: "चो ओयु", lon: 86.6608, lat: 28.0942, height: 8188, kind: "himal",
    fact: "Sixth highest. 'Turquoise goddess', standing beside the old Nangpa La trade pass.",
    factNe: "विश्वको छैटौं अग्लो हिमाल, नाङ्पा ला भञ्ज्याङ नजिक।" },
  { id: "dhaulagiri", name: "Dhaulagiri I", nameNe: "धौलागिरी", lon: 83.4933, lat: 28.6967, height: 8167, kind: "himal",
    fact: "Seventh highest, the 'white mountain'. The deep Kali Gandaki gorge separates it from Annapurna.",
    factNe: "विश्वको सातौं अग्लो 'सेतो हिमाल'। कालीगण्डकी गल्छीले यसलाई अन्नपूर्णबाट छुट्याउँछ।" },
  { id: "manaslu", name: "Manaslu", nameNe: "मनास्लु", lon: 84.5597, lat: 28.5497, height: 8163, kind: "himal",
    fact: "Eighth highest, the 'mountain of the spirit', in Gorkha district.",
    factNe: "विश्वको आठौं अग्लो हिमाल, गोरखा जिल्लामा।" },
  { id: "annapurna", name: "Annapurna I", nameNe: "अन्नपूर्ण", lon: 83.8203, lat: 28.5961, height: 8091, kind: "himal",
    fact: "Tenth highest and the first 8,000 m peak ever climbed (1950). Towers over Pokhara.",
    factNe: "विश्वको दशौं अग्लो, आरोहण गरिएको पहिलो ८,००० मिटरभन्दा अग्लो हिमाल (१९५०)।" },
  { id: "langtang", name: "Langtang Lirung", nameNe: "लाङटाङ लिरुङ", lon: 85.5183, lat: 28.2564, height: 7227, kind: "himal",
    fact: "Highest peak of the Langtang range, the closest big himal to Kathmandu.",
    factNe: "लाङटाङ हिमशृङ्खलाको सबैभन्दा अग्लो चुचुरो, काठमाडौंबाट नजिकै।" },
  { id: "gaurishankar", name: "Gauri Shankar", nameNe: "गौरीशङ्कर", lon: 86.3361, lat: 27.9533, height: 7134, kind: "himal",
    fact: "A sacred twin-summited peak named after Shiva (Shankar) and his consort Gauri.",
    factNe: "शिव (शङ्कर) र गौरीको नाममा रहेको पवित्र जुम्ल्याहा चुचुरो।" },
];

export const LANDMARKS: Place[] = [
  { id: "kathmandu", name: "Kathmandu", nameNe: "काठमाडौं", lon: 85.324, lat: 27.7172, height: 1400, kind: "landmark",
    fact: "Nepal's capital, a valley of temples with seven UNESCO World Heritage monument zones.",
    factNe: "नेपालको राजधानी, सात विश्व सम्पदा क्षेत्र भएको मन्दिरैमन्दिरको उपत्यका।" },
  { id: "pokhara", name: "Pokhara", nameNe: "पोखरा", lon: 83.9856, lat: 28.2096, height: 822, kind: "landmark",
    fact: "Lakeside city and gateway to the Annapurna range.",
    factNe: "तालहरूको सहर र अन्नपूर्ण क्षेत्रको प्रवेशद्वार।" },
  { id: "phewa", name: "Phewa Lake", nameNe: "फेवा ताल", lon: 83.945, lat: 28.2153, height: 742, kind: "landmark",
    fact: "Nepal's second largest lake. On calm mornings it mirrors Machhapuchhre.",
    factNe: "नेपालको दोस्रो ठूलो ताल, जसमा माछापुच्छ्रेको प्रतिबिम्ब देखिन्छ।" },
  { id: "lukla", name: "Lukla (Tenzing–Hillary Airport)", nameNe: "लुक्ला विमानस्थल", lon: 86.7317, lat: 27.6874, height: 2845, kind: "landmark",
    fact: "A short, sloping mountain runway and the gateway to Everest.",
    factNe: "छोटो र भिरालो पहाडी धावनमार्ग, सगरमाथा क्षेत्रको प्रवेशद्वार।" },
];

export const PLACES = [...HIMALS, ...LANDMARKS];

/** Cities used for urban ground colour and night lights. r is a real-world radius in km. */
export const CITIES: Array<{ lon: number; lat: number; r: number; lights: number }> = [
  { lon: 85.324, lat: 27.705, r: 7, lights: 1600 }, // Kathmandu + Lalitpur
  { lon: 85.429, lat: 27.671, r: 3, lights: 350 }, // Bhaktapur
  { lon: 83.9856, lat: 28.2096, r: 4, lights: 600 }, // Pokhara
  { lon: 87.27, lat: 26.455, r: 4, lights: 500 }, // Biratnagar
  { lon: 84.87, lat: 27.0, r: 3.5, lights: 400 }, // Birgunj
  { lon: 84.43, lat: 27.68, r: 3.5, lights: 400 }, // Bharatpur
  { lon: 83.45, lat: 27.7, r: 3, lights: 300 }, // Butwal
  { lon: 87.28, lat: 26.81, r: 2.5, lights: 250 }, // Dharan
  { lon: 85.03, lat: 27.43, r: 2.5, lights: 220 }, // Hetauda
  { lon: 85.92, lat: 26.73, r: 2.5, lights: 250 }, // Janakpur
  { lon: 81.62, lat: 28.05, r: 3, lights: 280 }, // Nepalgunj
  { lon: 80.59, lat: 28.7, r: 3, lights: 260 }, // Dhangadhi
  { lon: 87.27, lat: 26.66, r: 2, lights: 200 }, // Itahari
  { lon: 81.63, lat: 28.6, r: 2, lights: 160 }, // Birendranagar
];

/** Runways. Kept at playable size (not compressed with the map). Heading in degrees true. */
export const RUNWAYS = {
  kathmandu: { lon: 85.3591, lat: 27.6966, heading: 20, length: 2800, width: 60, level: 1338 },
  lukla: { lon: 86.7317, lat: 27.6874, heading: 60, length: 1500, width: 45, level: 2845 },
} as const;

/** Approximate Nepal border (lon, lat), for the map overlay only. */
export const NEPAL_OUTLINE: Array<[number, number]> = [
  [80.06, 28.84], [80.25, 29.45], [80.36, 29.8], [80.6, 30.42], [81.0, 30.25], [81.25, 30.42], [81.55, 30.38],
  [82.1, 30.33], [82.5, 30.0], [83.0, 29.6], [83.55, 29.2], [84.1, 29.25], [84.2, 28.9], [84.9, 28.6],
  [85.2, 28.32], [85.7, 28.35], [86.0, 27.95], [86.45, 28.1], [86.9, 27.98], [87.4, 27.85], [88.1, 27.88],
  [88.2, 27.4], [88.05, 26.95], [88.15, 26.65], [88.0, 26.38], [87.3, 26.4], [86.7, 26.45], [86.0, 26.65],
  [85.6, 26.85], [85.2, 26.75], [84.6, 27.35], [84.1, 27.5], [83.4, 27.45], [83.0, 27.35], [82.7, 27.5],
  [82.0, 27.9], [81.5, 28.15], [81.0, 28.4], [80.5, 28.6],
];

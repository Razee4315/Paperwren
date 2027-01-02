"""Fit both sides of a card on one sheet."""

HINT = "Front above back on one A4 sheet. Crop both sides closely to fit 85.6 × 54 mm."

ROWS = [
    ("ID card", "شناختی کارڈ", "بطاقة هوية", "身份证", "पहचान पत्र", "Identificación",
     "Carte d’identité", "Удостоверение", "Identidade", "Kimlik kartı"),
    (
        HINT,
        "ایک A4 صفحے پر سامنے کا رخ اوپر اور پچھلا رخ نیچے۔ دونوں رخ کناروں تک تراشیں تاکہ 85.6 × 54 ملی میٹر میں آئیں۔",
        "الوجه الأمامي فوق الخلفي على ورقة A4 واحدة. قصّ الوجهين بدقة ليلائما مقاس 85.6 × 54 مم.",
        "在一张 A4 纸上，正面在上，背面在下。沿边缘裁剪两面，以适合 85.6 × 54 毫米的尺寸。",
        "एक A4 शीट पर आगे का भाग ऊपर और पीछे का भाग नीचे। 85.6 × 54 मिमी में फ़िट करने के लिए दोनों को किनारों तक काटें।",
        "Anverso arriba y reverso abajo en una hoja A4. Recorta ambos por los bordes para ajustarlos a 85,6 × 54 mm.",
        "Recto au-dessus du verso sur une feuille A4. Recadrez chaque face au plus près pour tenir dans 85,6 × 54 mm.",
        "Лицевая сторона над оборотной на одном листе A4. Обрежьте обе по краям под размер 85,6 × 54 мм.",
        "Frente acima do verso em uma folha A4. Recorte os dois lados rente às bordas para caber em 85,6 × 54 mm.",
        "Tek A4 sayfasında ön yüz üstte, arka yüz altta. 85,6 × 54 mm alana sığdırmak için iki yüzü de kenarlardan kırpın.",
    ),
]

IT = {
    "ID card": "Documento",
    HINT: "Fronte sopra il retro su un foglio A4. Ritaglia entrambi i lati lungo i bordi per adattarli a 85,6 × 54 mm.",
}

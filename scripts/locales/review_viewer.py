"""The viewer, after two people used it: filling in a form, small print in
a Word file, what a button saves, and what to do with a damaged PDF.

Each row carries Turkish as a tenth column, after Portuguese.
"""

# No longer said anywhere.
RETIRED = {
    "Save as a file",
    "Save a copy with them",
    "The file is damaged or isn't a valid PDF.",
}

ROWS = [
    ("Fill in",
     "پُر کریں", "تعبئة", "填写", "भरें", "Rellenar", "Remplir", "Заполнить", "Preencher", "Doldur"),
    ("Too small to read?",
     "پڑھنے کے لیے بہت چھوٹا ہے؟",
     "هل النص أصغر من أن يُقرأ؟",
     "字太小，看不清？",
     "पढ़ने के लिए बहुत छोटा है?",
     "¿Demasiado pequeño para leer?",
     "Trop petit pour être lu ?",
     "Слишком мелко?",
     "Pequeno demais para ler?",
     "Okumak için çok mu küçük?"),
    ("Save a PDF with the highlights",
     "نمایاں الفاظ کے ساتھ PDF محفوظ کریں",
     "حفظ ملف PDF مع التمييزات",
     "保存带高亮的 PDF",
     "हाइलाइट के साथ PDF सहेजें",
     "Guardar un PDF con los resaltados",
     "Enregistrer un PDF avec les surlignages",
     "Сохранить PDF с выделениями",
     "Salvar um PDF com os destaques",
     "Vurgularla bir PDF kaydet"),
    ("Save as a text file (.md)",
     "ٹیکسٹ فائل (.md) کے طور پر محفوظ کریں",
     "حفظ كملف نصي (.md)",
     "保存为文本文件 (.md)",
     "टेक्स्ट फ़ाइल (.md) के रूप में सहेजें",
     "Guardar como archivo de texto (.md)",
     "Enregistrer en fichier texte (.md)",
     "Сохранить как текстовый файл (.md)",
     "Salvar como arquivo de texto (.md)",
     "Metin dosyası (.md) olarak kaydet"),
    ("This PDF is damaged or incomplete. Download it again, or ask for a new copy.",
     "یہ PDF خراب یا نامکمل ہے۔ اسے دوبارہ ڈاؤن لوڈ کریں، یا نئی نقل مانگیں۔",
     "ملف PDF هذا تالف أو غير مكتمل. نزّله من جديد، أو اطلب نسخة جديدة.",
     "此 PDF 已损坏或不完整。请重新下载，或向对方要一份新的。",
     "यह PDF खराब या अधूरी है। इसे फिर से डाउनलोड करें, या नई प्रति माँगें।",
     "Este PDF está dañado o incompleto. Descárgalo de nuevo o pide otra copia.",
     "Ce PDF est endommagé ou incomplet. Téléchargez-le à nouveau ou demandez une nouvelle copie.",
     "Этот PDF повреждён или неполон. Скачайте его снова или попросите новую копию.",
     "Este PDF está danificado ou incompleto. Baixe-o novamente ou peça uma nova cópia.",
     "Bu PDF bozuk veya eksik. Yeniden indirin ya da yeni bir kopya isteyin."),
]

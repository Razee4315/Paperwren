"""Finding a tool by the word a person has for it, on Home and in Tools.
Same language order as strings.py, with Turkish as a tenth column after
Portuguese.

The lists of words are never shown: they are what a search is matched
against, so each language has its own words, not a word for word
translation. English words are looked in as well, in every language."""

# Home's field now looks for tools too, and the Tools screen begins with
# a field, not an introduction.
RETIRED = {
    "Search your files",
    "Search recent files",
    "A little help with your paperwork",
    "Choose a tool below. We'll guide you through it.",
}

ROWS = [
    ("Search files and tools", "فائلیں اور اوزار تلاش کریں", "ابحث عن ملف أو أداة", "搜索文件和工具", "फ़ाइलें और औज़ार खोजें", "Busca archivos y herramientas", "Rechercher fichiers et outils", "Поиск файлов и инструментов", "Buscar arquivos e ferramentas", "Dosya ve araç arayın"),
    ("Print a file", "فائل پرنٹ کریں", "طباعة ملف", "打印文件", "फ़ाइल प्रिंट करें", "Imprimir un archivo", "Imprimer un fichier", "Напечатать файл", "Imprimir um arquivo", "Dosya yazdır"),
    ("Open the file, then choose Print in its menu", "فائل کھولیں، پھر اس کے مینو میں پرنٹ منتخب کریں", "افتح الملف، ثم اختر «طباعة» من قائمته", "打开文件，然后在菜单中选择“打印”", "फ़ाइल खोलें, फिर उसके मेनू में प्रिंट चुनें", "Abre el archivo y elige Imprimir en su menú", "Ouvrez le fichier, puis choisissez Imprimer dans son menu", "Откройте файл и выберите «Печать» в его меню", "Abra o arquivo e escolha Imprimir no menu dele", "Dosyayı açın, sonra menüsünden Yazdır'ı seçin"),
    # What each tool is also called.
    ("sign signature signing fill form initials date", "دستخط سائن فارم پُر پر بھریں تاریخ", "توقيع وقع إمضاء تعبئة نموذج استمارة تاريخ", "签名 签字 签署 填写 填表 表格 日期", "हस्ताक्षर साइन दस्तखत फ़ॉर्म फॉर्म भरें तारीख", "firma firmar rellenar formulario iniciales fecha", "signature signer remplir formulaire initiales paraphe date", "подпись подписать роспись заполнить форма бланк анкета инициалы дата", "assinatura assinar preencher formulário iniciais rubrica data", "imza imzala doldur form paraf tarih"),
    ("scan scanner camera photo paper receipt", "اسکین سکین کیمرہ تصویر کاغذ رسید", "مسح ماسح سكان كاميرا صورة ورق إيصال", "扫描 扫描仪 相机 拍照 纸张 收据", "स्कैन कैमरा फ़ोटो काग़ज़ कागज रसीद", "escanear escáner cámara foto papel recibo", "scanner scan numériser appareil photo papier reçu", "скан сканер сканировать камера фото бумага чек", "escanear scanner digitalizar câmera foto papel recibo", "tara tarama tarayıcı kamera fotoğraf kağıt fiş"),
    ("highlight draw write annotate comment underline marker", "ہائی لائٹ نمایاں لکھیں ڈرا تبصرہ خط کشیدہ نشان", "تمييز تظليل رسم كتابة تعليق تسطير", "高亮 画 写 批注 注释 评论 下划线 标记", "हाइलाइट लिखें ड्रॉ चित्र टिप्पणी रेखांकित", "resaltar subrayar dibujar escribir anotar comentario", "surligner souligner dessiner écrire annoter commentaire", "выделить подчеркнуть рисовать писать пометка комментарий маркер", "destacar realçar sublinhar desenhar escrever anotar comentário", "vurgula altını çiz çizim yaz not yorum işaretle"),
    ("shrink smaller reduce compress size email", "چھوٹا چھوٹی کم سائز کمپریس سکیڑیں ای میل", "تصغير أصغر تقليل ضغط حجم بريد", "缩小 更小 变小 减小 压缩 大小 邮件", "छोटा छोटी कम कंप्रेस आकार साइज़ ईमेल", "reducir achicar pequeño menor comprimir tamaño peso correo", "réduire petit plus léger compresser taille poids e-mail", "уменьшить меньше сжать сжатие размер почта", "reduzir diminuir menor comprimir tamanho e-mail", "küçült küçük azalt sıkıştır boyut e-posta"),
    ("copy text extract words recognize handwriting ocr", "متن نقل کاپی الفاظ پہچان", "نسخ نص استخراج كلمات التعرف", "复制文字 提取文字 识别 文本", "टेक्स्ट कॉपी शब्द पहचान निकालें", "copiar texto extraer palabras reconocer", "copier texte extraire mots reconnaître reconnaissance", "копировать текст извлечь слова распознать распознавание", "copiar texto extrair palavras reconhecer", "metin kopyala çıkar kelime tanıma"),
    ("join combine merge put together one file add", "جوڑیں ملائیں یکجا اکٹھا ایک فائل شامل", "دمج جمع ضم ربط ملف واحد إضافة", "合并 组合 拼接 连接 合成", "जोड़ें मिलाएँ मिलाना एक साथ एक फ़ाइल", "unir juntar combinar fusionar un solo archivo añadir", "joindre réunir assembler combiner fusionner un seul fichier ajouter", "соединить склеить объединить слить вместе один файл добавить", "unir juntar combinar mesclar um só arquivo adicionar", "birleştir birleştirme ekle tek dosya bir araya getir"),
    ("rotate turn reorder move delete remove pages", "گھمائیں ترتیب منتقل حذف ہٹائیں صفحات", "تدوير ترتيب نقل حذف إزالة صفحات", "旋转 排序 移动 删除 页面", "घुमाएँ क्रम हटाएँ मिटाएँ पृष्ठ पेज", "girar rotar reordenar mover eliminar borrar quitar páginas", "pivoter tourner réordonner déplacer supprimer enlever pages", "повернуть переставить порядок переместить удалить страницы", "girar rotacionar reordenar mover excluir apagar remover páginas", "döndür sırala taşı sil çıkar sayfalar"),
    ("split separate cut divide extract save pages", "تقسیم الگ کاٹیں نکالیں صفحات", "تقسيم فصل قص استخراج صفحات", "拆分 分割 分开 剪切 提取 页面", "अलग बाँटें काटें निकालें पृष्ठ पेज", "dividir separar cortar extraer páginas", "diviser séparer couper découper extraire pages", "разделить разрезать отделить извлечь вырезать страницы", "dividir separar cortar extrair páginas", "böl ayır kes ayıkla sayfalar"),
    ("photo picture image jpg jpeg png convert", "تصویر تصاویر فوٹو تبدیل", "صورة صور تحويل", "照片 图片 图像 转换", "फ़ोटो फोटो चित्र तस्वीर बदलें", "foto imagen convertir", "photo image convertir", "фото фотография картинка изображение конвертировать преобразовать", "foto imagem converter", "fotoğraf resim görsel dönüştür çevir"),
    ("number numbering count pages", "نمبر شمار گنتی صفحات", "ترقيم رقم أرقام عدد", "编号 页码 数字", "नंबर संख्या क्रमांक पेज", "numerar número numeración", "numéro numéroter numérotation", "номер нумерация пронумеровать", "numerar número numeração", "numara numaralandır"),
    ("stamp draft confidential logo", "مہر مسودہ خفیہ لوگو", "ختم مسودة سري شعار", "印章 草稿 机密 标志", "मुहर ड्राफ़्ट गोपनीय लोगो", "sello borrador confidencial logotipo", "tampon brouillon confidentiel logo", "штамп черновик конфиденциально логотип", "carimbo rascunho confidencial logotipo", "damga taslak gizli logo"),
    ("lock protect encrypt secure password", "لاک تالا محفوظ خفیہ پاس ورڈ", "قفل حماية تشفير كلمة سر", "锁定 加锁 保护 加密 密码", "लॉक ताला सुरक्षित पासवर्ड", "bloquear proteger cifrar contraseña clave seguro", "verrouiller protéger chiffrer mot de passe sécuriser", "закрыть защитить зашифровать пароль замок", "bloquear proteger criptografar senha", "kilitle koru şifrele şifre parola"),
    ("unlock decrypt password", "ان لاک کھولیں پاس ورڈ", "فتح إلغاء القفل كلمة سر", "解锁 解密 密码", "अनलॉक खोलें पासवर्ड", "desbloquear descifrar contraseña clave", "déverrouiller déchiffrer mot de passe", "разблокировать снять расшифровать пароль", "desbloquear descriptografar senha", "kilidi aç kilit şifre çöz parola"),
    ("print printer printing", "پرنٹ پرنٹر چھاپیں", "طباعة طابعة اطبع", "打印 打印机", "प्रिंट प्रिंटर छापें", "imprimir impresora impresión", "imprimer imprimante impression", "печать печатать распечатать напечатать принтер", "imprimir impressora impressão", "yazdır yazıcı baskı"),
    ("note write memo list", "نوٹ لکھیں یادداشت فہرست", "ملاحظة اكتب كتابة مذكرة قائمة", "笔记 便签 备忘 记事 清单", "नोट लिखें मेमो सूची", "nota escribir apunte lista", "note écrire mémo liste", "заметка запись записать список", "nota escrever anotação lista", "not yaz liste"),
]

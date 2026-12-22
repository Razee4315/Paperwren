"""What the second round of two readers found."""

# Named one script to a reader of any language.
RETIRED = {
    "Clear print reads best. Handwriting, faint scans and Nastaliq Urdu can come out with mistakes.",
    "Your PDF is ready",
    "Open editor",
    # Round three, the second reader.
    "Note locked",
    "Upload",
    "Extract",
    "Or type a size",
    "Other details",
    "Save as a text file (.md)",
    "Pick a PNG of your signature, or a photo of it signed on white paper. Paper is made clear.",
    "Pick a PNG of your stamp, or a photo of it on white paper.",
    # Round three.
    "Add page",
    "Add your details to get started",
    "Read its text",
}

ROWS = [
    ("Clear print reads best. Handwriting and faint scans can come out with mistakes.", "صاف چھپائی سب سے بہتر پڑھی جاتی ہے۔ ہاتھ کی لکھائی، دھندلے اسکین اور نستعلیق اردو میں غلطیاں ہو سکتی ہیں۔", "الطباعة الواضحة تُقرأ بأفضل شكل. قد تظهر أخطاء في خط اليد والمسوحات الباهتة.", "清晰的印刷文字识别效果最好。手写和模糊的扫描件可能会出错。", "साफ़ छपाई सबसे अच्छी पढ़ी जाती है। हाथ की लिखावट और धुंधले स्कैन में ग़लतियाँ हो सकती हैं।", "La letra impresa clara se lee mejor. La escritura a mano y los escaneos tenues pueden salir con errores.", "Un texte imprimé net se lit le mieux. L'écriture manuscrite et les scans pâles peuvent comporter des erreurs.", "Лучше всего читается чёткая печать. В рукописном тексте и бледных сканах возможны ошибки.", "Texto impresso nítido é lido melhor. Escrita à mão e digitalizações fracas podem sair com erros.", "Net baskılar en iyi şekilde okunur. El yazısı ve silik taramalar hatalı çıkabilir."),
    ("author name hidden details metadata location private", "مصنف نام پوشیدہ تفصیلات مقام نجی", "المؤلف الاسم مخفي تفاصيل بيانات الموقع خصوصية", "作者 姓名 隐藏 信息 元数据 位置 隐私", "लेखक नाम छिपा विवरण मेटाडेटा स्थान निजी", "autor nombre oculto detalles metadatos ubicación privado", "auteur nom caché détails métadonnées lieu privé", "автор имя скрытые сведения метаданные место приватность", "autor nome oculto detalhes metadados localização privado", "yazar ad gizli ayrıntılar meta veri konum özel"),
    ("There is no page {n}.", "صفحہ {n} موجود نہیں۔", "لا توجد صفحة {n}.", "没有第 {n} 页。", "पृष्ठ {n} नहीं है।", "No hay página {n}.", "Il n’y a pas de page {n}.", "Страницы {n} нет.", "Não há página {n}.", "{n}. sayfa yok."),
    ("Dotted words were hard to read. Check them.", "نقطوں والے الفاظ پڑھنا مشکل تھا۔ انہیں جانچ لیں۔", "كانت الكلمات المنقّطة صعبة القراءة. تحقّق منها.", "带点线的字词难以辨认，请核对。", "बिंदीदार रेखा वाले शब्द पढ़ना मुश्किल था। उन्हें जाँच लें।", "Las palabras con puntos debajo se leían mal. Revísalas.", "Les mots soulignés de points étaient difficiles à lire. Vérifiez-les.", "Слова с точками снизу читались плохо. Проверьте их.", "As palavras com pontos por baixo foram difíceis de ler. Confira-as.", "Altı noktalı sözcükler zor okundu. Bunları denetleyin."),
    ("Locked. It closes when you leave Notes.", "لاک ہو گیا۔ نوٹس سے نکلتے ہی یہ بند ہو جائے گا۔", "قُفلت. ستُغلق عند مغادرة الملاحظات.", "已锁定。离开笔记后即关闭。", "लॉक हो गया। नोट्स से निकलते ही यह बंद हो जाएगा।", "Bloqueada. Se cierra al salir de Notas.", "Verrouillée. Elle se ferme quand vous quittez Notes.", "Заблокировано. Закроется, когда вы выйдете из заметок.", "Bloqueada. Fecha quando você sair de Notas.", "Kilitlendi. Notlar'dan çıkınca kapanır."),
    ("Save these pages", "یہ صفحات محفوظ کریں", "حفظ هذه الصفحات", "保存这些页", "ये पृष्ठ सहेजें", "Guardar estas páginas", "Enregistrer ces pages", "Сохранить эти страницы", "Salvar estas páginas", "Bu sayfaları kaydet"),
    ("Each of these pages as its own PDF", "ان میں سے ہر صفحہ الگ PDF", "كل صفحة من هذه في ملف PDF مستقل", "这些页各存为一个 PDF", "इनमें से हर पृष्ठ अलग PDF में", "Cada una de estas páginas en su propio PDF", "Chacune de ces pages dans son propre PDF", "Каждая из этих страниц отдельным PDF", "Cada uma destas páginas no seu próprio PDF", "Bu sayfaların her biri kendi PDF'si olarak"),
    ("For example {n}", "مثلاً {n}", "مثلًا {n}", "例如 {n}", "जैसे {n}", "Por ejemplo {n}", "Par exemple {n}", "Например, {n}", "Por exemplo {n}", "Örneğin {n}"),
    ("Other hidden data", "دیگر چھپی معلومات", "بيانات مخفية أخرى", "其他隐藏数据", "अन्य छिपी जानकारी", "Otros datos ocultos", "Autres données cachées", "Другие скрытые данные", "Outros dados ocultos", "Diğer gizli veriler"),
    ("Save as a text file", "ٹیکسٹ فائل کے طور پر محفوظ کریں", "حفظ كملف نصي", "另存为文本文件", "टेक्स्ट फ़ाइल के रूप में सहेजें", "Guardar como archivo de texto", "Enregistrer en fichier texte", "Сохранить как текстовый файл", "Salvar como arquivo de texto", "Metin dosyası olarak kaydet"),
    ("Pick a picture of your signature on white paper. The paper is removed.", "سفید کاغذ پر اپنے دستخط کی تصویر چنیں۔ کاغذ ہٹا دیا جاتا ہے۔", "اختر صورة لتوقيعك على ورق أبيض. تُزال الورقة.", "选择一张签在白纸上的签名图片，纸张会被去除。", "सफ़ेद काग़ज़ पर अपने हस्ताक्षर की तस्वीर चुनें। काग़ज़ हटा दिया जाता है।", "Elige una imagen de tu firma en papel blanco. El papel se quita.", "Choisissez une image de votre signature sur papier blanc. Le papier est retiré.", "Выберите снимок подписи на белой бумаге. Бумага убирается.", "Escolha uma imagem da sua assinatura em papel branco. O papel é removido.", "Beyaz kağıttaki imzanızın bir resmini seçin. Kağıt kaldırılır."),
    ("Pick a picture of your stamp on white paper. The paper is removed.", "سفید کاغذ پر اپنی مہر کی تصویر چنیں۔ کاغذ ہٹا دیا جاتا ہے۔", "اختر صورة لختمك على ورق أبيض. تُزال الورقة.", "选择一张盖在白纸上的印章图片，纸张会被去除。", "सफ़ेद काग़ज़ पर अपनी मुहर की तस्वीर चुनें। काग़ज़ हटा दिया जाता है।", "Elige una imagen de tu sello en papel blanco. El papel se quita.", "Choisissez une image de votre tampon sur papier blanc. Le papier est retiré.", "Выберите снимок печати на белой бумаге. Бумага убирается.", "Escolha uma imagem do seu carimbo em papel branco. O papel é removido.", "Beyaz kağıttaki damganızın bir resmini seçin. Kağıt kaldırılır."),
    # Round three: a photo's look was chosen, and this keeps the page.
    ("Use this page", "یہ صفحہ استعمال کریں", "استخدم هذه الصفحة", "使用此页", "यह पृष्ठ इस्तेमाल करें", "Usar esta página", "Utiliser cette page", "Взять эту страницу", "Usar esta página", "Bu sayfayı kullan"),
]

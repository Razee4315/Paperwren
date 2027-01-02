"""The interface's translations, one row per string.

Each row: English (the key used in the code), then Urdu, Arabic,
Chinese (Simplified), Hindi, Spanish, French, Russian, Portuguese
(Brazilian), and optionally Turkish. A row without Turkish takes it from
turkish.py. A dict gives one form per plural category of that language.
Run scripts/make-locales.py to write src/lib/locales/*.ts from this file.
"""

LANGS = ["ur", "ar", "zh", "hi", "es", "fr", "ru", "pt"]

ROWS = [
    ("Text encoding", "متن کی انکوڈنگ", "ترميز النص", "文本编码", "टेक्स्ट एन्कोडिंग", "Codificación del texto", "Encodage du texte", "Кодировка текста", "Codificação do texto"),
    ("Page breaks may differ from Word.", "صفحات کی تقسیم Word سے مختلف ہو سکتی ہے۔", "قد تختلف فواصل الصفحات عن Word.", "分页可能与 Word 不同。", "पृष्ठ विराम Word से अलग हो सकते हैं।", "Los saltos de página pueden diferir de Word.", "Les sauts de page peuvent différer de Word.", "Разрывы страниц могут отличаться от Word.", "As quebras de página podem ser diferentes das do Word."),
    ("Chart preview unavailable", "چارٹ کا پیش منظر دستیاب نہیں", "معاينة المخطط غير متاحة", "图表预览不可用", "चार्ट पूर्वावलोकन उपलब्ध नहीं है", "Vista previa del gráfico no disponible", "Aperçu du graphique indisponible", "Предпросмотр диаграммы недоступен", "Pré-visualização do gráfico indisponível"),
    # ---- common ----
    ("Cancel", "منسوخ کریں", "إلغاء", "取消", "रद्द करें", "Cancelar", "Annuler", "Отмена", "Cancelar"),
    ("Close", "بند کریں", "إغلاق", "关闭", "बंद करें", "Cerrar", "Fermer", "Закрыть", "Fechar"),
    ("OK", "ٹھیک ہے", "موافق", "确定", "ठीक है", "Aceptar", "OK", "OK", "OK"),
    ("Done", "ہو گیا", "تم", "完成", "हो गया", "Listo", "Terminé", "Готово", "Concluir"),
    ("Open", "کھولیں", "فتح", "打开", "खोलें", "Abrir", "Ouvrir", "Открыть", "Abrir"),
    ("Back", "واپس", "رجوع", "返回", "वापस", "Atrás", "Retour", "Назад", "Voltar"),
    ("Find", "تلاش کریں", "بحث", "查找", "खोजें", "Buscar", "Rechercher", "Найти", "Buscar"),
    ("Delete", "حذف کریں", "حذف", "删除", "हटाएँ", "Eliminar", "Supprimer", "Удалить", "Excluir"),
    ("Remove", "ہٹائیں", "إزالة", "移除", "हटाएँ", "Quitar", "Retirer", "Убрать", "Remover"),
    ("Undo", "واپس لیں", "تراجع", "撤销", "पूर्ववत करें", "Deshacer", "Annuler", "Отменить", "Desfazer"),
    ("Go", "جائیں", "انتقال", "前往", "जाएँ", "Ir", "Aller", "Перейти", "Ir"),
    ("Next", "آگے", "التالي", "下一步", "आगे", "Siguiente", "Suivant", "Далее", "Avançar"),
    ("Skip", "چھوڑیں", "تخطي", "跳过", "छोड़ें", "Omitir", "Passer", "Пропустить", "Pular"),
    ("Print", "پرنٹ کریں", "طباعة", "打印", "प्रिंट करें", "Imprimir", "Imprimer", "Печать", "Imprimir"),
    ("Share", "شیئر کریں", "مشاركة", "分享", "साझा करें", "Compartir", "Partager", "Поделиться", "Compartilhar"),
    ("Details", "تفصیلات", "التفاصيل", "详细信息", "विवरण", "Detalles", "Détails", "Подробности", "Detalhes"),
    ("More", "مزید", "المزيد", "更多", "और", "Más", "Plus", "Ещё", "Mais"),
    ("Settings", "ترتیبات", "الإعدادات", "设置", "सेटिंग", "Ajustes", "Réglages", "Настройки", "Configurações"),
    ("All", "سب", "الكل", "全部", "सभी", "Todo", "Tout", "Все", "Todos"),
    ("Opening", "کھل رہا ہے", "جارٍ الفتح", "正在打开", "खुल रहा है", "Abriendo", "Ouverture", "Открывается", "Abrindo"),
    ("Opening {name}", "{name} کھل رہی ہے", "جارٍ فتح {name}", "正在打开 {name}", "{name} खुल रही है", "Abriendo {name}", "Ouverture de {name}", "Открывается {name}", "Abrindo {name}"),
    # ---- kinds ----
    ("PDF", "PDF", "PDF", "PDF", "PDF", "PDF", "PDF", "PDF", "PDF"),
    ("Documents", "دستاویزات", "المستندات", "文档", "दस्तावेज़", "Documentos", "Documents", "Документы", "Documentos"),
    ("Sheets", "شیٹس", "جداول البيانات", "表格", "शीट", "Hojas", "Feuilles", "Таблицы", "Planilhas"),
    ("Slides", "سلائیڈز", "العروض", "幻灯片", "स्लाइड", "Diapositivas", "Diapositives", "Слайды", "Slides"),
    ("Text", "متن", "نصوص", "文本", "टेक्स्ट", "Texto", "Texte", "Текст", "Texto"),
    ("Pictures", "تصاویر", "الصور", "图片", "चित्र", "Imágenes", "Images", "Изображения", "Imagens"),
    ("Other", "دیگر", "أخرى", "其他", "अन्य", "Otros", "Autres", "Другое", "Outros"),
    ("Chart", "چارٹ", "مخطط", "图表", "चार्ट", "Gráfico", "Graphique", "Диаграмма", "Gráfico"),
    ("Chart: {title}", "چارٹ: {title}", "مخطط: {title}", "图表：{title}", "चार्ट: {title}", "Gráfico: {title}", "Graphique : {title}", "Диаграмма: {title}", "Gráfico: {title}"),
    ("Diagram", "خاکہ", "رسم تخطيطي", "图示", "आरेख", "Diagrama", "Diagramme", "Схема", "Diagrama"),
    ("Embedded object", "شامل شدہ شے", "كائن مضمّن", "嵌入对象", "एम्बेड की गई वस्तु", "Objeto incrustado", "Objet incorporé", "Встроенный объект", "Objeto incorporado"),
    ("Image", "تصویر", "صورة", "图片", "चित्र", "Imagen", "Image", "Изображение", "Imagem"),
    # ---- opening files ----
    ("Couldn't open the file picker", "فائل چننے والا نہیں کھل سکا", "تعذّر فتح منتقي الملفات", "无法打开文件选择器", "फ़ाइल चुनने की स्क्रीन नहीं खुल सकी", "No se pudo abrir el selector de archivos", "Impossible d'ouvrir le sélecteur de fichiers", "Не удалось открыть выбор файла", "Não foi possível abrir o seletor de arquivos"),
    ("This file", "یہ فائل", "هذا الملف", "此文件", "यह फ़ाइल", "Este archivo", "Ce fichier", "Этот файл", "Este arquivo"),
    ("File not found", "فائل نہیں ملی", "الملف غير موجود", "找不到文件", "फ़ाइल नहीं मिली", "Archivo no encontrado", "Fichier introuvable", "Файл не найден", "Arquivo não encontrado"),
    ("{file} has been moved or deleted. Choose it again to update this recent.", "{file} منتقل یا حذف ہو چکی ہے۔ اس اندراج کو تازہ کرنے کے لیے اسے دوبارہ چنیں۔", "{file} نُقل أو حُذف. اختره مجددًا لتحديث هذا العنصر.", "{file} 已被移动或删除。请重新选择它以更新这条记录。", "{file} हटा दी गई है या कहीं और ले जाई गई है। इस प्रविष्टि को अपडेट करने के लिए इसे फिर से चुनें।", "{file} se ha movido o eliminado. Elígelo de nuevo para actualizar este reciente.", "{file} a été déplacé ou supprimé. Choisissez-le à nouveau pour mettre à jour ce fichier récent.", "{file} перемещён или удалён. Выберите его снова, чтобы обновить эту запись в недавних.", "{file} foi movido ou excluído. Escolha-o novamente para atualizar este arquivo recente."),
    ("Access expired", "رسائی ختم ہو گئی", "انتهت صلاحية الوصول", "访问权限已过期", "पहुँच समाप्त हो गई", "El acceso ha caducado", "Accès expiré", "Доступ истёк", "Acesso expirado"),
    ("Paperwren no longer has access to {file}. Choose it again to restore access.", "Paperwren کو اب {file} تک رسائی نہیں رہی۔ رسائی بحال کرنے کے لیے اسے دوبارہ چنیں۔", "لم يعد لدى Paperwren إذن الوصول إلى {file}. اختره مجددًا لاستعادة الوصول.", "Paperwren 已无法访问 {file}。请重新选择它以恢复访问。", "Paperwren के पास अब {file} तक पहुँच नहीं है। पहुँच बहाल करने के लिए इसे फिर से चुनें।", "Paperwren ya no tiene acceso a {file}. Elígelo de nuevo para recuperar el acceso.", "Paperwren n'a plus accès à {file}. Choisissez-le à nouveau pour rétablir l'accès.", "{file}: у Paperwren больше нет доступа. Выберите файл снова, чтобы восстановить доступ.", "O Paperwren não tem mais acesso a {file}. Escolha-o novamente para restaurar o acesso."),
    ("Couldn't read the file", "فائل نہیں پڑھی جا سکی", "تعذّرت قراءة الملف", "无法读取文件", "फ़ाइल पढ़ी नहीं जा सकी", "No se pudo leer el archivo", "Impossible de lire le fichier", "Не удалось прочитать файл", "Não foi possível ler o arquivo"),
    ("{file} could not be read. The app that provided it may be unavailable.", "{file} نہیں پڑھی جا سکی۔ ممکن ہے اسے فراہم کرنے والی ایپ دستیاب نہ ہو۔", "تعذّرت قراءة {file}. ربما التطبيق الذي وفّره غير متاح.", "无法读取 {file}。提供它的应用可能不可用。", "{file} पढ़ी नहीं जा सकी। हो सकता है इसे देने वाला ऐप उपलब्ध न हो।", "No se pudo leer {file}. Puede que la aplicación que lo proporcionó no esté disponible.", "Impossible de lire {file}. L'application qui l'a fourni est peut-être indisponible.", "Не удалось прочитать {file}. Возможно, приложение, предоставившее файл, недоступно.", "Não foi possível ler {file}. O aplicativo que o forneceu pode estar indisponível."),
    ("Empty file", "خالی فائل", "ملف فارغ", "空文件", "खाली फ़ाइल", "Archivo vacío", "Fichier vide", "Пустой файл", "Arquivo vazio"),
    ("{file} contains no data.", "{file} میں کوئی ڈیٹا نہیں۔", "{file} لا يحتوي على بيانات.", "{file} 不包含任何数据。", "{file} में कोई डेटा नहीं है।", "{file} no contiene datos.", "{file} ne contient aucune donnée.", "{file} не содержит данных.", "{file} não contém dados."),
    ("File is damaged", "فائل خراب ہے", "الملف تالف", "文件已损坏", "फ़ाइल खराब है", "El archivo está dañado", "Le fichier est endommagé", "Файл повреждён", "O arquivo está danificado"),
    ("{file} looks damaged or incomplete. Try downloading it again.", "{file} خراب یا نامکمل لگتی ہے۔ اسے دوبارہ ڈاؤن لوڈ کر کے دیکھیں۔", "يبدو أن {file} تالف أو غير مكتمل. جرّب تنزيله من جديد.", "{file} 似乎已损坏或不完整。请尝试重新下载。", "{file} खराब या अधूरी लगती है। इसे फिर से डाउनलोड करके देखें।", "{file} parece dañado o incompleto. Prueba a descargarlo de nuevo.", "{file} semble endommagé ou incomplet. Essayez de le télécharger à nouveau.", "Похоже, {file} повреждён или неполон. Попробуйте скачать его снова.", "{file} parece danificado ou incompleto. Tente baixá-lo novamente."),
    ("Unsupported file", "غیر معاون فائل", "ملف غير مدعوم", "不支持的文件", "असमर्थित फ़ाइल", "Archivo no compatible", "Fichier non pris en charge", "Неподдерживаемый файл", "Arquivo não compatível"),
    ("Paperwren opens PDF, Word, Excel, PowerPoint, OpenDocument, RTF, EPUB, CSV, Markdown and text files, comic books, pictures and source code.", "Paperwren یہ فائلیں کھولتا ہے: PDF، Word، Excel، PowerPoint، OpenDocument، RTF، EPUB، CSV، Markdown، متن، کامک کتابیں، تصاویر اور سورس کوڈ۔", "يفتح Paperwren ملفات PDF و Word و Excel و PowerPoint و OpenDocument و RTF و EPUB و CSV و Markdown والنصوص، والقصص المصوّرة والصور والشيفرة المصدرية.", "Paperwren 可打开 PDF、Word、Excel、PowerPoint、OpenDocument、RTF、EPUB、CSV、Markdown、文本文件、漫画、图片和源代码。", "Paperwren PDF, Word, Excel, PowerPoint, OpenDocument, RTF, EPUB, CSV, Markdown, टेक्स्ट फ़ाइलें, कॉमिक किताबें, चित्र और सोर्स कोड खोलता है।", "Paperwren abre archivos PDF, Word, Excel, PowerPoint, OpenDocument, RTF, EPUB, CSV, Markdown y de texto, además de cómics, imágenes y código fuente.", "Paperwren ouvre les fichiers PDF, Word, Excel, PowerPoint, OpenDocument, RTF, EPUB, CSV, Markdown et texte, ainsi que les BD, les images et le code source.", "Paperwren открывает файлы PDF, Word, Excel, PowerPoint, OpenDocument, RTF, EPUB, CSV, Markdown и текстовые файлы, а также комиксы, изображения и исходный код.", "O Paperwren abre arquivos PDF, Word, Excel, PowerPoint, OpenDocument, RTF, EPUB, CSV, Markdown e de texto, além de quadrinhos, imagens e código-fonte."),
    ("Can't unlock this file", "یہ فائل اَن لاک نہیں ہو سکتی", "تعذّر فتح قفل هذا الملف", "无法解锁此文件", "यह फ़ाइल अनलॉक नहीं हो सकती", "No se puede desbloquear este archivo", "Impossible de déverrouiller ce fichier", "Не удаётся разблокировать этот файл", "Não é possível desbloquear este arquivo"),
    ("{file} is protected in a way Paperwren can't open (a certificate or rights management, not a password).", "{file} ایسے طریقے سے محفوظ ہے جسے Paperwren نہیں کھول سکتا (سرٹیفکیٹ یا حقوق کا انتظام، پاس ورڈ نہیں)۔", "{file} محميّ بطريقة لا يستطيع Paperwren فتحها (شهادة أو إدارة حقوق، لا كلمة مرور).", "{file} 的保护方式 Paperwren 无法打开（证书或权限管理，而非密码）。", "{file} इस तरह सुरक्षित है जिसे Paperwren नहीं खोल सकता (प्रमाणपत्र या अधिकार प्रबंधन, पासवर्ड नहीं)।", "{file} está protegido de un modo que Paperwren no puede abrir (un certificado o gestión de derechos, no una contraseña).", "{file} est protégé d'une manière que Paperwren ne peut pas ouvrir (certificat ou gestion des droits, et non mot de passe).", "{file} защищён способом, который Paperwren не может открыть (сертификатом или управлением правами, а не паролем).", "{file} está protegido de um jeito que o Paperwren não consegue abrir (um certificado ou gerenciamento de direitos, não uma senha)."),
    ("Couldn't show this file", "یہ فائل نہیں دکھائی جا سکی", "تعذّر عرض هذا الملف", "无法显示此文件", "यह फ़ाइल दिखाई नहीं जा सकी", "No se pudo mostrar este archivo", "Impossible d'afficher ce fichier", "Не удалось показать этот файл", "Não foi possível mostrar este arquivo"),
    ("“{name}” contains something Paperwren can't draw. The file itself is untouched.", "“{name}” میں کچھ ایسا ہے جو Paperwren نہیں دکھا سکتا۔ اصل فائل جوں کی توں ہے۔", "يحتوي “{name}” على شيء لا يستطيع Paperwren رسمه. الملف نفسه لم يُمس.", "“{name}”包含 Paperwren 无法绘制的内容。文件本身未被改动。", "“{name}” में कुछ ऐसा है जिसे Paperwren नहीं दिखा सकता। फ़ाइल जैसी थी वैसी ही है।", "“{name}” contiene algo que Paperwren no puede dibujar. El archivo en sí no se ha tocado.", "“{name}” contient un élément que Paperwren ne sait pas dessiner. Le fichier lui-même n'a pas été modifié.", "«{name}» содержит то, что Paperwren не может отобразить. Сам файл не изменён.", "“{name}” contém algo que o Paperwren não consegue desenhar. O arquivo em si não foi alterado."),
    ("Locate file", "فائل ڈھونڈیں", "تحديد موقع الملف", "查找文件", "फ़ाइल ढूँढें", "Buscar archivo", "Localiser le fichier", "Найти файл", "Localizar arquivo"),
    ("This is a large file", "یہ ایک بڑی فائل ہے", "هذا ملف كبير", "这是一个大文件", "यह एक बड़ी फ़ाइल है", "Este archivo es grande", "Ce fichier est volumineux", "Это большой файл", "Este é um arquivo grande"),
    ("Open anyway", "پھر بھی کھولیں", "فتح على أي حال", "仍然打开", "फिर भी खोलें", "Abrir de todos modos", "Ouvrir quand même", "Всё равно открыть", "Abrir mesmo assim"),
    ("“{name}” is {size}. It may take a while to open, and a file this size can be more than this device has room for.", "“{name}” کا حجم {size} ہے۔ اسے کھلنے میں وقت لگ سکتا ہے، اور اتنی بڑی فائل اس آلے کی گنجائش سے زیادہ ہو سکتی ہے۔", "حجم “{name}” هو {size}. قد يستغرق فتحه بعض الوقت، وملف بهذا الحجم قد يفوق ما يتسع له هذا الجهاز.", "“{name}”大小为 {size}。打开可能需要一些时间，这么大的文件可能超出此设备的容量。", "“{name}” का आकार {size} है। इसे खुलने में समय लग सकता है, और इतनी बड़ी फ़ाइल इस डिवाइस की क्षमता से अधिक हो सकती है।", "“{name}” ocupa {size}. Puede tardar en abrirse, y un archivo de este tamaño puede ser más de lo que cabe en este dispositivo.", "“{name}” pèse {size}. Son ouverture peut prendre du temps, et un fichier de cette taille peut dépasser la capacité de cet appareil.", "«{name}» весит {size}. Открытие может занять время, а файл такого размера может не поместиться на этом устройстве.", "“{name}” tem {size}. Pode demorar para abrir, e um arquivo deste tamanho pode ser maior do que cabe neste dispositivo."),
    # ---- home ----
    ("Yesterday", "کل", "أمس", "昨天", "कल", "Ayer", "Hier", "Вчера", "Ontem"),
    ("Up late", "رات گئے", "سهرة طيبة", "夜深了", "देर रात", "Trasnochando", "Encore debout", "Доброй ночи", "Acordado até tarde"),
    ("Good morning", "صبح بخیر", "صباح الخير", "早上好", "सुप्रभात", "Buenos días", "Bonjour", "Доброе утро", "Bom dia"),
    ("Good afternoon", "سہ پہر بخیر", "طاب نهارك", "下午好", "नमस्कार", "Buenas tardes", "Bon après-midi", "Добрый день", "Boa tarde"),
    ("Good evening", "شام بخیر", "مساء الخير", "晚上好", "शुभ संध्या", "Buenas noches", "Bonsoir", "Добрый вечер", "Boa noite"),
    ("Page {n}", "صفحہ {n}", "الصفحة {n}", "第 {n} 页", "पृष्ठ {n}", "Página {n}", "Page {n}", "Страница {n}", "Página {n}"),
    ("Slide {n}", "سلائیڈ {n}", "الشريحة {n}", "第 {n} 张幻灯片", "स्लाइड {n}", "Diapositiva {n}", "Diapositive {n}", "Слайд {n}", "Slide {n}"),
    ("Couldn't open the folder picker", "فولڈر چننے والا نہیں کھل سکا", "تعذّر فتح منتقي المجلدات", "无法打开文件夹选择器", "फ़ोल्डर चुनने की स्क्रीन नहीं खुल सकी", "No se pudo abrir el selector de carpetas", "Impossible d'ouvrir le sélecteur de dossiers", "Не удалось открыть выбор папки", "Não foi possível abrir o seletor de pastas"),
    ("Pinned", "پن شدہ", "مثبّت", "已置顶", "पिन किया गया", "Fijados", "Épinglés", "Закреплённые", "Fixados"),
    ("{n}% read", "{n}% پڑھا گیا", "تمت قراءة {n}%", "已读 {n}%", "{n}% पढ़ा गया", "{n} % leído", "{n} % lu", "Прочитано {n}%", "{n}% lido"),
    ("Unavailable · tap to locate", "دستیاب نہیں · ڈھونڈنے کے لیے تھپتھپائیں", "غير متاح · انقر لتحديد موقعه", "不可用 · 点按以查找", "उपलब्ध नहीं · ढूँढने के लिए टैप करें", "No disponible · toca para buscarlo", "Indisponible · touchez pour le localiser", "Недоступен · нажмите, чтобы найти", "Indisponível · toque para localizar"),
    ("More actions for {name}", "{name} کے لیے مزید اختیارات", "إجراءات أخرى لـ {name}", "{name} 的更多操作", "{name} के लिए और विकल्प", "Más acciones para {name}", "Plus d'actions pour {name}", "Другие действия для {name}", "Mais ações para {name}"),
    ("Where to look", "کہاں دیکھیں", "مكان البحث", "查看位置", "कहाँ देखें", "Dónde buscar", "Où chercher", "Где искать", "Onde procurar"),
    ("Recent", "حالیہ", "الأخيرة", "最近", "हाल के", "Recientes", "Récents", "Недавние", "Recentes"),
    ("Add folder", "فولڈر شامل کریں", "إضافة مجلد", "添加文件夹", "फ़ोल्डर जोड़ें", "Añadir carpeta", "Ajouter un dossier", "Добавить папку", "Adicionar pasta"),
    ("Removed “{name}”. Its files are untouched.", "“{name}” ہٹا دیا گیا۔ اس کی فائلیں جوں کی توں ہیں۔", "تمت إزالة “{name}”. لم تُمس ملفاته.", "已移除“{name}”。其中的文件未被改动。", "“{name}” हटा दिया गया। इसकी फ़ाइलें जैसी थीं वैसी ही हैं।", "Se quitó “{name}”. Sus archivos no se han tocado.", "“{name}” a été retiré. Ses fichiers sont intacts.", "«{name}» убрана. Её файлы не тронуты.", "Removido “{name}”. Os arquivos não foram alterados."),
    ("Open any document", "کوئی بھی دستاویز کھولیں", "افتح أي مستند", "打开任何文档", "कोई भी दस्तावेज़ खोलें", "Abre cualquier documento", "Ouvrez n'importe quel document", "Откройте любой документ", "Abra qualquer documento"),
    ("Fast, private and offline. Everything you open shows up here.", "تیز، نجی اور آف لائن۔ آپ جو کچھ کھولیں گے یہاں نظر آئے گا۔", "سريع وخاص ويعمل دون اتصال. كل ما تفتحه يظهر هنا.", "快速、私密、离线。你打开的所有文件都会显示在这里。", "तेज़, निजी और ऑफ़लाइन। आप जो भी खोलेंगे वह यहाँ दिखेगा।", "Rápido, privado y sin conexión. Todo lo que abras aparecerá aquí.", "Rapide, privé et hors ligne. Tout ce que vous ouvrez apparaît ici.", "Быстро, приватно и офлайн. Всё, что вы откроете, появится здесь.", "Rápido, privado e offline. Tudo o que você abrir aparece aqui."),
    ("No ads · no accounts · no tracking", "نہ اشتہار · نہ اکاؤنٹ · نہ ٹریکنگ", "بلا إعلانات · بلا حسابات · بلا تتبّع", "无广告 · 无账号 · 无跟踪", "न विज्ञापन · न खाता · न ट्रैकिंग", "Sin anuncios · sin cuentas · sin rastreo", "Sans pub · sans compte · sans pistage", "Без рекламы · без аккаунтов · без слежки", "Sem anúncios · sem contas · sem rastreamento"),
    ("Browse a folder", "فولڈر دیکھیں", "تصفّح مجلدًا", "浏览文件夹", "फ़ोल्डर देखें", "Explorar una carpeta", "Parcourir un dossier", "Просмотреть папку", "Explorar uma pasta"),
    ("Search your files", "اپنی فائلیں تلاش کریں", "ابحث في ملفاتك", "搜索你的文件", "अपनी फ़ाइलें खोजें", "Busca en tus archivos", "Rechercher dans vos fichiers", "Поиск по файлам", "Pesquisar nos seus arquivos"),
    ("Search recent files", "حالیہ فائلیں تلاش کریں", "البحث في الملفات الأخيرة", "搜索最近的文件", "हाल की फ़ाइलें खोजें", "Buscar en archivos recientes", "Rechercher dans les fichiers récents", "Поиск в недавних файлах", "Pesquisar nos arquivos recentes"),
    ("Clear search", "تلاش صاف کریں", "مسح البحث", "清除搜索", "खोज साफ़ करें", "Borrar búsqueda", "Effacer la recherche", "Очистить поиск", "Limpar pesquisa"),
    ("Filter by type", "قسم کے لحاظ سے چھانٹیں", "التصفية حسب النوع", "按类型筛选", "प्रकार के अनुसार छाँटें", "Filtrar por tipo", "Filtrer par type", "Фильтр по типу", "Filtrar por tipo"),
    ("Nothing matches “{query}”.", "“{query}” سے کچھ نہیں ملا۔", "لا شيء يطابق “{query}”.", "没有与“{query}”匹配的内容。", "“{query}” से कुछ मेल नहीं खाता।", "Nada coincide con “{query}”.", "Rien ne correspond à “{query}”.", "Ничего не найдено по запросу «{query}».", "Nada corresponde a “{query}”."),
    ("No files of this type yet.", "اس قسم کی کوئی فائل ابھی نہیں۔", "لا توجد ملفات من هذا النوع بعد.", "还没有这种类型的文件。", "इस प्रकार की कोई फ़ाइल अभी नहीं है।", "Aún no hay archivos de este tipo.", "Aucun fichier de ce type pour l'instant.", "Файлов этого типа пока нет.", "Ainda não há arquivos deste tipo."),
    ("Open file", "فائل کھولیں", "فتح ملف", "打开文件", "फ़ाइल खोलें", "Abrir archivo", "Ouvrir un fichier", "Открыть файл", "Abrir arquivo"),
    ("Unpinned", "پن ہٹا دیا گیا", "أُلغي التثبيت", "已取消置顶", "पिन हटाया गया", "Ya no está fijado", "Désépinglé", "Откреплено", "Desafixado"),
    ("Pinned to the top", "اوپر پن کر دیا گیا", "ثُبّت في الأعلى", "已置顶", "ऊपर पिन किया गया", "Fijado arriba", "Épinglé en haut", "Закреплено вверху", "Fixado no topo"),
    ("Unpin", "پن ہٹائیں", "إلغاء التثبيت", "取消置顶", "पिन हटाएँ", "Desfijar", "Désépingler", "Открепить", "Desafixar"),
    ("Pin to top", "اوپر پن کریں", "تثبيت في الأعلى", "置顶", "ऊपर पिन करें", "Fijar arriba", "Épingler en haut", "Закрепить вверху", "Fixar no topo"),
    ("Couldn't share this file", "یہ فائل شیئر نہیں ہو سکی", "تعذّرت مشاركة هذا الملف", "无法分享此文件", "यह फ़ाइल साझा नहीं हो सकी", "No se pudo compartir este archivo", "Impossible de partager ce fichier", "Не удалось поделиться этим файлом", "Não foi possível compartilhar este arquivo"),
    ("Save a copy", "نقل محفوظ کریں", "حفظ نسخة", "保存副本", "प्रति सहेजें", "Guardar una copia", "Enregistrer une copie", "Сохранить копию", "Salvar uma cópia"),
    ("No other app can open this file", "کوئی اور ایپ یہ فائل نہیں کھول سکتی", "لا يوجد تطبيق آخر يفتح هذا الملف", "没有其他应用可以打开此文件", "कोई और ऐप यह फ़ाइल नहीं खोल सकता", "Ninguna otra aplicación puede abrir este archivo", "Aucune autre application ne peut ouvrir ce fichier", "Ни одно другое приложение не может открыть этот файл", "Nenhum outro aplicativo pode abrir este arquivo"),
    ("Open in another app", "کسی اور ایپ میں کھولیں", "فتح في تطبيق آخر", "用其他应用打开", "किसी और ऐप में खोलें", "Abrir en otra aplicación", "Ouvrir dans une autre application", "Открыть в другом приложении", "Abrir em outro aplicativo"),
    ("Couldn't show the folder", "فولڈر نہیں دکھایا جا سکا", "تعذّر عرض المجلد", "无法显示文件夹", "फ़ोल्डर दिखाया नहीं जा सका", "No se pudo mostrar la carpeta", "Impossible d'afficher le dossier", "Не удалось показать папку", "Não foi possível mostrar a pasta"),
    ("Show in folder", "فولڈر میں دکھائیں", "إظهار في المجلد", "在文件夹中显示", "फ़ोल्डर में दिखाएँ", "Mostrar en la carpeta", "Afficher dans le dossier", "Показать в папке", "Mostrar na pasta"),
    ("The file itself is not deleted", "اصل فائل حذف نہیں ہوتی", "الملف نفسه لا يُحذف", "文件本身不会被删除", "फ़ाइल खुद नहीं हटती", "El archivo en sí no se elimina", "Le fichier lui-même n'est pas supprimé", "Сам файл не удаляется", "O arquivo em si não é excluído"),
    ("Removed from recents", "حالیہ فہرست سے ہٹا دیا گیا", "أُزيل من الأخيرة", "已从最近中移除", "हाल की सूची से हटाया गया", "Quitado de recientes", "Retiré des récents", "Убрано из недавних", "Removido dos recentes"),
    ("Remove from recents", "حالیہ فہرست سے ہٹائیں", "إزالة من الأخيرة", "从最近中移除", "हाल की सूची से हटाएँ", "Quitar de recientes", "Retirer des récents", "Убрать из недавних", "Remover dos recentes"),
    # ---- folders ----
    ("Looking through {name}", "{name} میں دیکھا جا رہا ہے", "جارٍ البحث في {name}", "正在查看 {name}", "{name} में देखा जा रहा है", "Revisando {name}", "Exploration de {name}", "Просматривается {name}", "Procurando em {name}"),
    ("Paperwren can't reach “{name}” any more. It may have been moved, or access to it was withdrawn.", "Paperwren اب “{name}” تک نہیں پہنچ سکتا۔ شاید اسے منتقل کر دیا گیا ہے یا اس تک رسائی واپس لے لی گئی ہے۔", "لم يعد Paperwren قادرًا على الوصول إلى “{name}”. ربما نُقل أو سُحب إذن الوصول إليه.", "Paperwren 已无法访问“{name}”。它可能已被移动，或访问权限已被撤销。", "Paperwren अब “{name}” तक नहीं पहुँच पा रहा। हो सकता है इसे कहीं और ले जाया गया हो या इसकी पहुँच वापस ले ली गई हो।", "Paperwren ya no puede acceder a “{name}”. Puede que se haya movido o que se haya retirado el acceso.", "Paperwren ne peut plus accéder à “{name}”. Il a peut-être été déplacé, ou l'accès a été retiré.", "Paperwren больше не может получить доступ к «{name}». Возможно, папку переместили или доступ к ней отозван.", "O Paperwren não consegue mais acessar “{name}”. Pode ter sido movido, ou o acesso foi retirado."),
    ("Try again", "دوبارہ کوشش کریں", "إعادة المحاولة", "重试", "फिर कोशिश करें", "Reintentar", "Réessayer", "Повторить", "Tentar novamente"),
    ("Remove folder", "فولڈر ہٹائیں", "إزالة المجلد", "移除文件夹", "फ़ोल्डर हटाएँ", "Quitar carpeta", "Retirer le dossier", "Убрать папку", "Remover pasta"),
    ("Search {name}", "{name} میں تلاش کریں", "البحث في {name}", "搜索 {name}", "{name} में खोजें", "Buscar en {name}", "Rechercher dans {name}", "Поиск в {name}", "Pesquisar em {name}"),
    ("Look again", "دوبارہ دیکھیں", "إعادة الفحص", "重新查看", "फिर से देखें", "Volver a revisar", "Actualiser", "Обновить", "Procurar de novo"),
    ("Remove this folder from Paperwren", "یہ فولڈر Paperwren سے ہٹائیں", "إزالة هذا المجلد من Paperwren", "从 Paperwren 中移除此文件夹", "यह फ़ोल्डर Paperwren से हटाएँ", "Quitar esta carpeta de Paperwren", "Retirer ce dossier de Paperwren", "Убрать эту папку из Paperwren", "Remover esta pasta do Paperwren"),
    ("No documents in this folder.", "اس فولڈر میں کوئی دستاویز نہیں۔", "لا توجد مستندات في هذا المجلد.", "此文件夹中没有文档。", "इस फ़ोल्डर में कोई दस्तावेज़ नहीं है।", "No hay documentos en esta carpeta.", "Aucun document dans ce dossier.", "В этой папке нет документов.", "Nenhum documento nesta pasta."),
    ("No files of this type here.", "یہاں اس قسم کی کوئی فائل نہیں۔", "لا توجد ملفات من هذا النوع هنا.", "这里没有这种类型的文件。", "यहाँ इस प्रकार की कोई फ़ाइल नहीं है।", "Aquí no hay archivos de este tipo.", "Aucun fichier de ce type ici.", "Здесь нет файлов этого типа.", "Nenhum arquivo deste tipo aqui."),
    ("Showing the first {n} documents.", "پہلی {n} دستاویزات دکھائی جا رہی ہیں۔", "تُعرض أول {n} مستند.", "显示前 {n} 个文档。", "पहले {n} दस्तावेज़ दिखाए जा रहे हैं।", "Se muestran los primeros {n} documentos.", "Affichage des {n} premiers documents.", "Показаны первые документы: {n}.", "Mostrando os primeiros {n} documentos."),
    # ---- welcome ----
    ("Offline", "آف لائن", "دون اتصال", "离线", "ऑफ़लाइन", "Sin conexión", "Hors ligne", "Офлайн", "Offline"),
    ("No accounts", "کوئی اکاؤنٹ نہیں", "بلا حسابات", "无需账号", "कोई खाता नहीं", "Sin cuentas", "Sans compte", "Без аккаунтов", "Sem contas"),
    ("No ads", "کوئی اشتہار نہیں", "بلا إعلانات", "无广告", "कोई विज्ञापन नहीं", "Sin anuncios", "Sans publicité", "Без рекламы", "Sem anúncios"),
    ("Meet Paperwren", "Paperwren سے ملیے", "تعرّف على Paperwren", "认识 Paperwren", "Paperwren से मिलिए", "Te presentamos Paperwren", "Voici Paperwren", "Знакомьтесь: Paperwren", "Conheça o Paperwren"),
    ("Opens everything", "سب کچھ کھولتا ہے", "يفتح كل شيء", "什么都能打开", "सब कुछ खोलता है", "Lo abre todo", "Ouvre tout", "Открывает всё", "Abre tudo"),
    ("PDF, Word, Excel, PowerPoint, OpenDocument, EPUB books, comics, pictures and text. Even old .doc and .ppt files.", "PDF، Word، Excel، PowerPoint، OpenDocument، EPUB کتابیں، کامکس، تصاویر اور متن۔ پرانی .doc اور .ppt فائلیں بھی۔", "PDF و Word و Excel و PowerPoint و OpenDocument وكتب EPUB والقصص المصوّرة والصور والنصوص. حتى ملفات .doc و .ppt القديمة.", "PDF、Word、Excel、PowerPoint、OpenDocument、EPUB 电子书、漫画、图片和文本。连旧的 .doc 和 .ppt 文件也可以。", "PDF, Word, Excel, PowerPoint, OpenDocument, EPUB किताबें, कॉमिक्स, चित्र और टेक्स्ट। पुरानी .doc और .ppt फ़ाइलें भी।", "PDF, Word, Excel, PowerPoint, OpenDocument, libros EPUB, cómics, imágenes y texto. Incluso archivos .doc y .ppt antiguos.", "PDF, Word, Excel, PowerPoint, OpenDocument, livres EPUB, BD, images et texte. Même les anciens fichiers .doc et .ppt.", "PDF, Word, Excel, PowerPoint, OpenDocument, книги EPUB, комиксы, изображения и текст. Даже старые файлы .doc и .ppt.", "PDF, Word, Excel, PowerPoint, OpenDocument, livros EPUB, quadrinhos, imagens e texto. Até arquivos .doc e .ppt antigos."),
    ("Private by design", "بنیاد ہی سے نجی", "خاص بطبيعته", "天生私密", "शुरू से ही निजी", "Privado por diseño", "Privé par nature", "Приватность заложена в основу", "Privado por design"),
    ("Pick a look", "اپنا انداز چنیں", "اختر مظهرًا", "选择外观", "अपना रूप चुनें", "Elige un aspecto", "Choisissez un style", "Выберите оформление", "Escolha um visual"),
    ("Paper, Sand or Ink, all easy on the eyes. Change it any time in Settings.", "کاغذ، ریت یا سیاہی، سب آنکھوں کے لیے آرام دہ۔ ترتیبات میں کبھی بھی بدلیں۔", "ورق أو رمل أو حبر، وكلها مريحة للعين. غيّره متى شئت من الإعدادات.", "纸、沙或墨，都很护眼。可随时在设置中更改。", "काग़ज़, रेत या स्याही, सभी आँखों के लिए आरामदेह। सेटिंग में कभी भी बदलें।", "Papel, Arena o Tinta, todos descansados para la vista. Cámbialo cuando quieras en Ajustes.", "Papier, Sable ou Encre, tous doux pour les yeux. Changez-le à tout moment dans les Réglages.", "Бумага, Песок или Чернила — все приятны для глаз. Это можно изменить в любой момент в настройках.", "Papel, Areia ou Tinta, todos agradáveis aos olhos. Mude quando quiser em Configurações."),
    ("Steps", "مراحل", "الخطوات", "步骤", "चरण", "Pasos", "Étapes", "Шаги", "Etapas"),
    ("Step {n}", "مرحلہ {n}", "الخطوة {n}", "第 {n} 步", "चरण {n}", "Paso {n}", "Étape {n}", "Шаг {n}", "Etapa {n}"),
    ("Start reading", "پڑھنا شروع کریں", "ابدأ القراءة", "开始阅读", "पढ़ना शुरू करें", "Empezar a leer", "Commencer à lire", "Начать чтение", "Começar a ler"),
    # ---- settings ----
    ("Appearance", "ظاہری شکل", "المظهر", "外观", "रूप-रंग", "Apariencia", "Apparence", "Оформление", "Aparência"),
    ("Theme", "تھیم", "السمة", "主题", "थीम", "Tema", "Thème", "Тема", "Tema"),
    ("Language", "زبان", "اللغة", "语言", "भाषा", "Idioma", "Langue", "Язык", "Idioma"),
    ("The language of Paperwren's own buttons and messages. Your documents are shown as they are.", "Paperwren کے اپنے بٹنوں اور پیغامات کی زبان۔ آپ کی دستاویزات جوں کی توں دکھائی جاتی ہیں۔", "لغة أزرار Paperwren ورسائله. مستنداتك تُعرض كما هي.", "Paperwren 自身按钮和消息的语言。你的文档按原样显示。", "Paperwren के अपने बटनों और संदेशों की भाषा। आपके दस्तावेज़ जैसे हैं वैसे ही दिखाए जाते हैं।", "El idioma de los botones y mensajes de Paperwren. Tus documentos se muestran tal como son.", "La langue des boutons et messages de Paperwren. Vos documents sont affichés tels quels.", "Язык кнопок и сообщений Paperwren. Ваши документы отображаются как есть.", "O idioma dos botões e das mensagens do Paperwren. Seus documentos são exibidos como são."),
    ("Auto", "خودکار", "تلقائي", "自动", "स्वचालित", "Auto", "Auto", "Авто", "Auto"),
    ("Paper", "کاغذ", "ورق", "纸", "काग़ज़", "Papel", "Papier", "Бумага", "Papel"),
    ("Sand", "ریت", "رمل", "沙", "रेत", "Arena", "Sable", "Песок", "Areia"),
    ("Ink", "سیاہی", "حبر", "墨", "स्याही", "Tinta", "Encre", "Чернила", "Tinta"),
    ("Reading", "مطالعہ", "القراءة", "阅读", "पढ़ना", "Lectura", "Lecture", "Чтение", "Leitura"),
    ("PDF opens at", "PDF اس طرح کھلے", "يُفتح PDF على", "PDF 打开方式", "PDF इस तरह खुले", "El PDF se abre en", "Le PDF s'ouvre en", "Открывать PDF", "O PDF abre em"),
    ("Fit width", "چوڑائی کے مطابق", "ملاءمة العرض", "适合宽度", "चौड़ाई के अनुसार", "Ajustar al ancho", "Pleine largeur", "По ширине", "Ajustar à largura"),
    ("Whole page", "پورا صفحہ", "الصفحة كاملة", "整页", "पूरा पृष्ठ", "Página completa", "Page entière", "Страница целиком", "Página inteira"),
    ("Automatic", "خودکار", "تلقائي", "自动", "स्वचालित", "Automático", "Automatique", "Автоматически", "Automático"),
    ("Remember where I stopped", "یاد رکھیں میں کہاں رکا تھا", "تذكّر أين توقفت", "记住我读到哪里", "याद रखें मैं कहाँ रुका था", "Recordar dónde me quedé", "Mémoriser où je me suis arrêté", "Запоминать, где я остановился", "Lembrar onde parei"),
    ("Reopen files at the same page and zoom", "فائلیں اسی صفحے اور زوم پر دوبارہ کھولیں", "إعادة فتح الملفات عند الصفحة والتكبير نفسيهما", "以相同的页面和缩放重新打开文件", "फ़ाइलें उसी पृष्ठ और ज़ूम पर फिर खोलें", "Reabrir los archivos en la misma página y con el mismo zoom", "Rouvrir les fichiers à la même page et au même zoom", "Открывать файлы на той же странице и в том же масштабе", "Reabrir arquivos na mesma página e com o mesmo zoom"),
    ("Keep the screen on", "اسکرین آن رکھیں", "إبقاء الشاشة مضاءة", "保持屏幕常亮", "स्क्रीन चालू रखें", "Mantener la pantalla encendida", "Garder l'écran allumé", "Не выключать экран", "Manter a tela ligada"),
    ("While a document is open, the screen won't dim or lock", "جب تک دستاویز کھلی ہو، اسکرین مدھم یا لاک نہیں ہوگی", "ما دام المستند مفتوحًا، لن تخفت الشاشة ولن تُقفل", "文档打开时，屏幕不会变暗或锁定", "जब तक दस्तावेज़ खुला है, स्क्रीन न धीमी होगी न लॉक होगी", "Mientras haya un documento abierto, la pantalla no se atenuará ni se bloqueará", "Tant qu'un document est ouvert, l'écran ne s'assombrit pas et ne se verrouille pas", "Пока открыт документ, экран не гаснет и не блокируется", "Enquanto um documento estiver aberto, a tela não escurece nem bloqueia"),
    ("Files", "فائلیں", "الملفات", "文件", "फ़ाइलें", "Archivos", "Fichiers", "Файлы", "Arquivos"),
    ("Keep a list of recent files", "حالیہ فائلوں کی فہرست رکھیں", "الاحتفاظ بقائمة الملفات الأخيرة", "保留最近文件列表", "हाल की फ़ाइलों की सूची रखें", "Mantener una lista de archivos recientes", "Conserver la liste des fichiers récents", "Хранить список недавних файлов", "Manter uma lista de arquivos recentes"),
    ("Stored only on this device", "صرف اسی آلے پر محفوظ", "تُحفظ على هذا الجهاز فقط", "仅存储在此设备上", "केवल इसी डिवाइस पर सहेजी जाती है", "Se guarda solo en este dispositivo", "Enregistrée uniquement sur cet appareil", "Хранится только на этом устройстве", "Armazenada somente neste dispositivo"),
    ("Recents cleared and turned off", "حالیہ فہرست صاف کر کے بند کر دی گئی", "مُسحت الأخيرة وأُوقفت", "已清除并关闭最近记录", "हाल की सूची साफ़ करके बंद कर दी गई", "Recientes borrados y desactivados", "Récents effacés et désactivés", "Недавние очищены и отключены", "Recentes limpos e desativados"),
    ("Keep up to", "زیادہ سے زیادہ رکھیں", "الاحتفاظ بما يصل إلى", "最多保留", "अधिकतम इतनी रखें", "Conservar hasta", "Conserver jusqu'à", "Хранить до", "Manter até"),
    ("Recents cleared", "حالیہ فہرست صاف ہو گئی", "مُسحت الأخيرة", "已清除最近记录", "हाल की सूची साफ़ हो गई", "Recientes borrados", "Récents effacés", "Недавние очищены", "Recentes limpos"),
    ("Clear recent files", "حالیہ فائلیں صاف کریں", "مسح الملفات الأخيرة", "清除最近文件", "हाल की फ़ाइलें साफ़ करें", "Vaciar la lista de archivos recientes", "Vider la liste des fichiers récents", "Очистить недавние файлы", "Limpar arquivos recentes"),
    ("{n} on this device. Your files are not touched.", "اس آلے پر {n}۔ آپ کی فائلوں کو نہیں چھیڑا جاتا۔", "{n} على هذا الجهاز. ملفاتك لا تُمس.", "此设备上有 {n} 条。你的文件不会被改动。", "इस डिवाइस पर {n}। आपकी फ़ाइलों को छुआ नहीं जाता।", "{n} en este dispositivo. Tus archivos no se tocan.", "{n} sur cet appareil. Vos fichiers ne sont pas modifiés.", "{n} на этом устройстве. Ваши файлы не затрагиваются.", "{n} neste dispositivo. Seus arquivos não são alterados."),
    ("Delete stored copies", "محفوظ نقلیں حذف کریں", "حذف النسخ المخزّنة", "删除已存储的副本", "सहेजी गई प्रतियाँ हटाएँ", "Eliminar las copias guardadas", "Supprimer les copies enregistrées", "Удалить сохранённые копии", "Excluir as cópias armazenadas"),
    ("Copies of files you opened", "آپ کی کھولی ہوئی فائلوں کی نقلیں", "نسخ من الملفات التي فتحتها", "你打开过的文件的副本", "आपकी खोली हुई फ़ाइलों की प्रतियाँ", "Copias de los archivos que has abierto", "Copies des fichiers que vous avez ouverts", "Копии открытых вами файлов", "Cópias dos arquivos que você abriu"),
    (
        "{size} in {n} files you opened",
        {"one": "آپ کی کھولی ہوئی {n} فائل میں {size}", "other": "آپ کی کھولی ہوئی {n} فائلوں میں {size}"},
        {"one": "{size} في ملف واحد فتحته", "two": "{size} في ملفين فتحتهما", "few": "{size} في {n} ملفات فتحتها", "many": "{size} في {n} ملفًا فتحته", "other": "{size} في {n} ملف فتحته"},
        "你打开的 {n} 个文件共 {size}",
        {"one": "आपकी खोली हुई {n} फ़ाइल में {size}", "other": "आपकी खोली हुई {n} फ़ाइलों में {size}"},
        {"one": "{size} en {n} archivo que has abierto", "other": "{size} en {n} archivos que has abierto"},
        {"one": "{size} dans {n} fichier que vous avez ouvert", "other": "{size} dans {n} fichiers que vous avez ouverts"},
        {"one": "{size} в {n} открытом вами файле", "few": "{size} в {n} открытых вами файлах", "many": "{size} в {n} открытых вами файлах", "other": "{size} в {n} открытого вами файла"},
        {"one": "{size} em {n} arquivo que você abriu", "other": "{size} em {n} arquivos que você abriu"},
    ),
    ("Privacy", "رازداری", "الخصوصية", "隐私", "गोपनीयता", "Privacidad", "Confidentialité", "Конфиденциальность", "Privacidade"),
    ("Paperwren never connects to the internet. It has no ads, no accounts and no analytics, and it asks for no permissions.", "Paperwren کبھی انٹرنیٹ سے نہیں جڑتا۔ اس میں نہ اشتہار ہیں، نہ اکاؤنٹ، نہ تجزیات، اور یہ کوئی اجازت نہیں مانگتا۔", "لا يتصل Paperwren بالإنترنت أبدًا. لا إعلانات فيه ولا حسابات ولا تحليلات، ولا يطلب أي أذونات.", "Paperwren 从不连接互联网。它没有广告、账号和分析统计，也不请求任何权限。", "Paperwren कभी इंटरनेट से नहीं जुड़ता। इसमें न विज्ञापन हैं, न खाते, न एनालिटिक्स, और यह कोई अनुमति नहीं माँगता।", "Paperwren nunca se conecta a internet. No tiene anuncios, cuentas ni analíticas, y no pide ningún permiso.", "Paperwren ne se connecte jamais à internet. Il n'a ni publicité, ni compte, ni statistiques, et ne demande aucune autorisation.", "Paperwren никогда не подключается к интернету. В нём нет рекламы, аккаунтов и аналитики, и он не запрашивает никаких разрешений.", "O Paperwren nunca se conecta à internet. Não tem anúncios, contas nem análises, e não pede nenhuma permissão."),
    ("About", "تعارف", "حول", "关于", "परिचय", "Acerca de", "À propos", "О приложении", "Sobre"),
    ("Email address copied", "ای میل پتہ کاپی ہو گیا", "نُسخ عنوان البريد الإلكتروني", "已复制邮箱地址", "ईमेल पता कॉपी हो गया", "Dirección de correo copiada", "Adresse e-mail copiée", "Адрес электронной почты скопирован", "Endereço de e-mail copiado"),
    ("Contact", "رابطہ", "تواصل", "联系", "संपर्क", "Contacto", "Contact", "Контакты", "Contato"),
    ("Copy email address", "ای میل پتہ کاپی کریں", "نسخ عنوان البريد الإلكتروني", "复制邮箱地址", "ईमेल पता कॉपी करें", "Copiar dirección de correo", "Copier l'adresse e-mail", "Копировать адрес электронной почты", "Copiar endereço de e-mail"),
    ("Open-source licenses", "اوپن سورس لائسنس", "تراخيص المصادر المفتوحة", "开源许可", "ओपन-सोर्स लाइसेंस", "Licencias de código abierto", "Licences open source", "Лицензии открытого ПО", "Licenças de código aberto"),
    ("Delete stored copies?", "محفوظ نقلیں حذف کریں؟", "حذف النسخ المخزّنة؟", "删除已存储的副本？", "सहेजी गई प्रतियाँ हटाएँ?", "¿Eliminar las copias guardadas?", "Supprimer les copies enregistrées ?", "Удалить сохранённые копии?", "Excluir as cópias armazenadas?"),
    ("Files you open are kept as private copies so they can be reopened after the app is closed. Deleting them frees space; those recents will ask you to locate the file again.", "آپ کی کھولی ہوئی فائلیں نجی نقلوں کے طور پر رکھی جاتی ہیں تاکہ ایپ بند ہونے کے بعد دوبارہ کھل سکیں۔ انہیں حذف کرنے سے جگہ خالی ہوتی ہے؛ وہ حالیہ فائلیں آپ سے فائل دوبارہ ڈھونڈنے کو کہیں گی۔", "تُحفظ الملفات التي تفتحها كنسخ خاصة ليمكن فتحها مجددًا بعد إغلاق التطبيق. حذفها يوفّر مساحة، وستطلب منك تلك الملفات الأخيرة تحديد موقع الملف من جديد.", "你打开的文件会保留为私有副本，以便关闭应用后可以重新打开。删除它们可释放空间；这些最近记录会要求你重新查找文件。", "आपकी खोली हुई फ़ाइलें निजी प्रतियों के रूप में रखी जाती हैं ताकि ऐप बंद होने के बाद फिर खुल सकें। इन्हें हटाने से जगह खाली होती है; वे हाल की फ़ाइलें आपसे फ़ाइल फिर से ढूँढने को कहेंगी।", "Los archivos que abres se guardan como copias privadas para poder reabrirlos tras cerrar la aplicación. Eliminarlas libera espacio; esos recientes te pedirán que vuelvas a buscar el archivo.", "Les fichiers que vous ouvrez sont conservés en copies privées afin de pouvoir être rouverts après la fermeture de l'application. Les supprimer libère de l'espace ; ces fichiers récents vous demanderont de localiser à nouveau le fichier.", "Открытые вами файлы хранятся как закрытые копии, чтобы их можно было открыть снова после закрытия приложения. Удаление копий освобождает место; для таких недавних файлов потребуется снова найти файл.", "Os arquivos que você abre são mantidos como cópias privadas para poderem ser reabertos depois que o aplicativo for fechado. Excluí-las libera espaço; esses arquivos recentes pedirão que você localize o arquivo novamente."),
    ("Stored copies deleted", "محفوظ نقلیں حذف ہو گئیں", "حُذفت النسخ المخزّنة", "已删除存储的副本", "सहेजी गई प्रतियाँ हटा दी गईं", "Copias guardadas eliminadas", "Copies enregistrées supprimées", "Сохранённые копии удалены", "Cópias armazenadas excluídas"),
    # ---- viewer chrome ----
    ("Page {page} of {pages}. Go to page", "صفحہ {page} از {pages}۔ صفحے پر جائیں", "الصفحة {page} من {pages}. الانتقال إلى صفحة", "第 {page} 页，共 {pages} 页。前往页面", "पृष्ठ {page}, कुल {pages}। पृष्ठ पर जाएँ", "Página {page} de {pages}. Ir a la página", "Page {page} sur {pages}. Aller à la page", "Страница {page} из {pages}. Перейти к странице", "Página {page} de {pages}. Ir para a página"),
    ("Go to page", "صفحے پر جائیں", "الانتقال إلى صفحة", "前往页面", "पृष्ठ पर जाएँ", "Ir a la página", "Aller à la page", "Перейти к странице", "Ir para a página"),
    ("Page number, 1 to {pages}", "صفحہ نمبر، 1 سے {pages}", "رقم الصفحة، من 1 إلى {pages}", "页码，1 到 {pages}", "पृष्ठ संख्या, 1 से {pages}", "Número de página, de 1 a {pages}", "Numéro de page, de 1 à {pages}", "Номер страницы, от 1 до {pages}", "Número da página, de 1 a {pages}"),
    ("Password protected", "پاس ورڈ سے محفوظ", "محميّ بكلمة مرور", "受密码保护", "पासवर्ड से सुरक्षित", "Protegido con contraseña", "Protégé par mot de passe", "Защищено паролем", "Protegido por senha"),
    ("That password didn't work. Try again.", "یہ پاس ورڈ کام نہیں آیا۔ دوبارہ کوشش کریں۔", "كلمة المرور هذه لم تنجح. حاول مجددًا.", "密码不正确。请重试。", "यह पासवर्ड काम नहीं आया। फिर कोशिश करें।", "Esa contraseña no ha funcionado. Inténtalo de nuevo.", "Ce mot de passe n'a pas fonctionné. Réessayez.", "Пароль не подошёл. Попробуйте ещё раз.", "Essa senha não funcionou. Tente novamente."),
    ("Enter the password for “{name}”.", "“{name}” کا پاس ورڈ درج کریں۔", "أدخل كلمة مرور “{name}”.", "请输入“{name}”的密码。", "“{name}” का पासवर्ड डालें।", "Introduce la contraseña de “{name}”.", "Saisissez le mot de passe de “{name}”.", "Введите пароль для «{name}».", "Digite a senha de “{name}”."),
    ("Password", "پاس ورڈ", "كلمة المرور", "密码", "पासवर्ड", "Contraseña", "Mot de passe", "Пароль", "Senha"),
    ("Reset zoom", "زوم بحال کریں", "إعادة ضبط التكبير", "重置缩放", "ज़ूम रीसेट करें", "Restablecer zoom", "Réinitialiser le zoom", "Сбросить масштаб", "Redefinir zoom"),
    ("Reset zoom to 100%", "زوم 100% پر بحال کریں", "إعادة التكبير إلى 100%", "将缩放重置为 100%", "ज़ूम 100% पर रीसेट करें", "Restablecer el zoom al 100 %", "Réinitialiser le zoom à 100 %", "Сбросить масштаб до 100%", "Redefinir o zoom para 100%"),
    ("Zoom out", "چھوٹا کریں", "تصغير", "缩小", "छोटा करें", "Alejar", "Zoom arrière", "Уменьшить", "Diminuir zoom"),
    ("Zoom in", "بڑا کریں", "تكبير", "放大", "बड़ा करें", "Acercar", "Zoom avant", "Увеличить", "Aumentar zoom"),
    ("{n} of {total}", "{total} میں سے {n}", "{n} من {total}", "{n} / {total}", "{total} में से {n}", "{n} de {total}", "{n} sur {total}", "{n} из {total}", "{n} de {total}"),
    ("No results", "کوئی نتیجہ نہیں", "لا نتائج", "无结果", "कोई नतीजा नहीं", "Sin resultados", "Aucun résultat", "Нет результатов", "Nenhum resultado"),
    ("Find in document", "دستاویز میں تلاش کریں", "بحث في المستند", "在文档中查找", "दस्तावेज़ में खोजें", "Buscar en el documento", "Rechercher dans le document", "Найти в документе", "Buscar no documento"),
    ("Previous match", "پچھلا نتیجہ", "المطابقة السابقة", "上一个匹配项", "पिछला नतीजा", "Coincidencia anterior", "Résultat précédent", "Предыдущее совпадение", "Resultado anterior"),
    ("Next match", "اگلا نتیجہ", "المطابقة التالية", "下一个匹配项", "अगला नतीजा", "Coincidencia siguiente", "Résultat suivant", "Следующее совпадение", "Próximo resultado"),
    ("Close find", "تلاش بند کریں", "إغلاق البحث", "关闭查找", "खोज बंद करें", "Cerrar búsqueda", "Fermer la recherche", "Закрыть поиск", "Fechar busca"),
    ("A private copy kept by Paperwren", "Paperwren کی رکھی ہوئی نجی نقل", "نسخة خاصة يحتفظ بها Paperwren", "Paperwren 保留的私有副本", "Paperwren की रखी हुई निजी प्रति", "Una copia privada guardada por Paperwren", "Une copie privée conservée par Paperwren", "Закрытая копия, сохранённая Paperwren", "Uma cópia privada mantida pelo Paperwren"),
    ("Provided by another app", "کسی اور ایپ کی فراہم کردہ", "وفّره تطبيق آخر", "由其他应用提供", "किसी और ऐप ने दी है", "Proporcionado por otra aplicación", "Fourni par une autre application", "Предоставлено другим приложением", "Fornecido por outro aplicativo"),
    ("This browser", "یہ براؤزر", "هذا المتصفح", "此浏览器", "यह ब्राउज़र", "Este navegador", "Ce navigateur", "Этот браузер", "Este navegador"),
    ("Name", "نام", "الاسم", "名称", "नाम", "Nombre", "Nom", "Имя", "Nome"),
    ("Type", "قسم", "النوع", "类型", "प्रकार", "Tipo", "Type", "Тип", "Tipo"),
    ("Size", "حجم", "الحجم", "大小", "आकार", "Tamaño", "Taille", "Размер", "Tamanho"),
    ("Unknown", "نامعلوم", "غير معروف", "未知", "अज्ञात", "Desconocido", "Inconnue", "Неизвестно", "Desconhecido"),
    ("Location", "مقام", "الموقع", "位置", "स्थान", "Ubicación", "Emplacement", "Расположение", "Local"),
    ("Couldn't prepare this file for printing", "یہ فائل پرنٹ کے لیے تیار نہیں ہو سکی", "تعذّر تجهيز هذا الملف للطباعة", "无法准备打印此文件", "यह फ़ाइल प्रिंट के लिए तैयार नहीं हो सकी", "No se pudo preparar este archivo para imprimir", "Impossible de préparer ce fichier pour l'impression", "Не удалось подготовить этот файл к печати", "Não foi possível preparar este arquivo para impressão"),
    ("Text size", "متن کا سائز", "حجم النص", "文字大小", "टेक्स्ट का आकार", "Tamaño del texto", "Taille du texte", "Размер текста", "Tamanho do texto"),
    ("Reset text size", "متن کا سائز بحال کریں", "إعادة ضبط حجم النص", "重置文字大小", "टेक्स्ट का आकार रीसेट करें", "Restablecer el tamaño del texto", "Réinitialiser la taille du texte", "Сбросить размер текста", "Redefinir o tamanho do texto"),
    # ---- pdf ----
    ("Rotate", "گھمائیں", "تدوير", "旋转", "घुमाएँ", "Girar", "Pivoter", "Повернуть", "Girar"),
    ("Pages", "صفحات", "الصفحات", "页面", "पृष्ठ", "Páginas", "Pages", "Страницы", "Páginas"),
    ("This PDF has no outline", "اس PDF میں کوئی فہرست نہیں", "لا يحتوي هذا الـ PDF على فهرس", "此 PDF 没有目录", "इस PDF में कोई रूपरेखा नहीं है", "Este PDF no tiene índice", "Ce PDF n'a pas de sommaire", "В этом PDF нет оглавления", "Este PDF não tem sumário"),
    ("Contents", "فہرست", "المحتويات", "目录", "विषय-सूची", "Contenido", "Sommaire", "Содержание", "Sumário"),
    ("Preparing {n} pages for printing…", "{n} صفحات پرنٹ کے لیے تیار ہو رہے ہیں…", "جارٍ تجهيز {n} صفحة للطباعة…", "正在准备打印 {n} 页…", "{n} पृष्ठ प्रिंट के लिए तैयार हो रहे हैं…", "Preparando {n} páginas para imprimir…", "Préparation de {n} pages pour l'impression…", "Подготовка страниц к печати: {n}…", "Preparando {n} páginas para impressão…"),
    ("Switch between fit width and whole page", "چوڑائی کے مطابق اور پورے صفحے کے درمیان بدلیں", "التبديل بين ملاءمة العرض والصفحة كاملة", "在适合宽度和整页之间切换", "चौड़ाई के अनुसार और पूरे पृष्ठ के बीच बदलें", "Alternar entre ajustar al ancho y página completa", "Basculer entre pleine largeur et page entière", "Переключить: по ширине или страница целиком", "Alternar entre ajustar à largura e página inteira"),
    ("Opening PDF", "PDF کھل رہی ہے", "جارٍ فتح PDF", "正在打开 PDF", "PDF खुल रही है", "Abriendo PDF", "Ouverture du PDF", "Открывается PDF", "Abrindo PDF"),
    ("Can't open this PDF", "یہ PDF نہیں کھل سکتی", "تعذّر فتح هذا الـ PDF", "无法打开此 PDF", "यह PDF नहीं खुल सकती", "No se puede abrir este PDF", "Impossible d'ouvrir ce PDF", "Не удаётся открыть этот PDF", "Não é possível abrir este PDF"),
    ("The file is damaged or isn't a valid PDF.", "فائل خراب ہے یا درست PDF نہیں۔", "الملف تالف أو ليس PDF صالحًا.", "文件已损坏或不是有效的 PDF。", "फ़ाइल खराब है या सही PDF नहीं है।", "El archivo está dañado o no es un PDF válido.", "Le fichier est endommagé ou n'est pas un PDF valide.", "Файл повреждён или не является допустимым PDF.", "O arquivo está danificado ou não é um PDF válido."),
    (
        "{n} pages",
        {"one": "{n} صفحہ", "other": "{n} صفحات"},
        {"one": "صفحة واحدة", "two": "صفحتان", "few": "{n} صفحات", "many": "{n} صفحة", "other": "{n} صفحة"},
        "{n} 页",
        {"one": "{n} पृष्ठ", "other": "{n} पृष्ठ"},
        {"one": "{n} página", "other": "{n} páginas"},
        {"one": "{n} page", "other": "{n} pages"},
        {"one": "{n} страница", "few": "{n} страницы", "many": "{n} страниц", "other": "{n} страницы"},
        {"one": "{n} página", "other": "{n} páginas"},
    ),
    # ---- word ----
    ("Opening document", "دستاویز کھل رہی ہے", "جارٍ فتح المستند", "正在打开文档", "दस्तावेज़ खुल रहा है", "Abriendo documento", "Ouverture du document", "Открывается документ", "Abrindo documento"),
    ("Can't open this document", "یہ دستاویز نہیں کھل سکتی", "تعذّر فتح هذا المستند", "无法打开此文档", "यह दस्तावेज़ नहीं खुल सकता", "No se puede abrir este documento", "Impossible d'ouvrir ce document", "Не удаётся открыть этот документ", "Não é possível abrir este documento"),
    ("The file is damaged or isn't a valid Word document.", "فائل خراب ہے یا درست Word دستاویز نہیں۔", "الملف تالف أو ليس مستند Word صالحًا.", "文件已损坏或不是有效的 Word 文档。", "फ़ाइल खराब है या सही Word दस्तावेज़ नहीं है।", "El archivo está dañado o no es un documento de Word válido.", "Le fichier est endommagé ou n'est pas un document Word valide.", "Файл повреждён или не является допустимым документом Word.", "O arquivo está danificado ou não é um documento do Word válido."),
    ("Older Word format: formatting, tables and pictures are shown; the page layout is not.", "پرانا Word فارمیٹ: فارمیٹنگ، جدولیں اور تصاویر دکھائی جاتی ہیں؛ صفحے کا خاکہ نہیں۔", "تنسيق Word قديم: يُعرض التنسيق والجداول والصور، لا تخطيط الصفحة.", "旧版 Word 格式：会显示格式、表格和图片，但不显示页面布局。", "पुराना Word फ़ॉर्मेट: फ़ॉर्मेटिंग, तालिकाएँ और चित्र दिखाए जाते हैं; पृष्ठ का लेआउट नहीं।", "Formato antiguo de Word: se muestran el formato, las tablas y las imágenes; el diseño de página no.", "Ancien format Word : la mise en forme, les tableaux et les images sont affichés ; la mise en page ne l'est pas.", "Старый формат Word: форматирование, таблицы и изображения отображаются, а разметка страницы — нет.", "Formato antigo do Word: a formatação, as tabelas e as imagens são exibidas; o layout da página não."),
    ("OpenDocument text: formatting, tables and pictures are shown; the page layout is not.", "OpenDocument متن: فارمیٹنگ، جدولیں اور تصاویر دکھائی جاتی ہیں؛ صفحے کا خاکہ نہیں۔", "نص OpenDocument: يُعرض التنسيق والجداول والصور، لا تخطيط الصفحة.", "OpenDocument 文本：会显示格式、表格和图片，但不显示页面布局。", "OpenDocument टेक्स्ट: फ़ॉर्मेटिंग, तालिकाएँ और चित्र दिखाए जाते हैं; पृष्ठ का लेआउट नहीं।", "Texto OpenDocument: se muestran el formato, las tablas y las imágenes; el diseño de página no.", "Texte OpenDocument : la mise en forme, les tableaux et les images sont affichés ; la mise en page ne l'est pas.", "Текст OpenDocument: форматирование, таблицы и изображения отображаются, а разметка страницы — нет.", "Texto OpenDocument: a formatação, as tabelas e as imagens são exibidas; o layout da página não."),
    ("Showing the text of this RTF document.", "اس RTF دستاویز کا متن دکھایا جا رہا ہے۔", "يُعرض نص مستند RTF هذا.", "正在显示此 RTF 文档的文本。", "इस RTF दस्तावेज़ का टेक्स्ट दिखाया जा रहा है।", "Se muestra el texto de este documento RTF.", "Affichage du texte de ce document RTF.", "Показан текст этого документа RTF.", "Mostrando o texto deste documento RTF."),
    ("This file's formatting couldn't be read; showing its text.", "اس فائل کی فارمیٹنگ نہیں پڑھی جا سکی؛ اس کا متن دکھایا جا رہا ہے۔", "تعذّرت قراءة تنسيق هذا الملف؛ يُعرض نصّه.", "无法读取此文件的格式；正在显示其文本。", "इस फ़ाइल की फ़ॉर्मेटिंग पढ़ी नहीं जा सकी; इसका टेक्स्ट दिखाया जा रहा है।", "No se pudo leer el formato de este archivo; se muestra su texto.", "La mise en forme de ce fichier n'a pas pu être lue ; son texte est affiché.", "Не удалось прочитать форматирование этого файла; показан его текст.", "Não foi possível ler a formatação deste arquivo; mostrando o texto dele."),
    ("Can't open this file", "یہ فائل نہیں کھل سکتی", "تعذّر فتح هذا الملف", "无法打开此文件", "यह फ़ाइल नहीं खुल सकती", "No se puede abrir este archivo", "Impossible d'ouvrir ce fichier", "Не удаётся открыть этот файл", "Não é possível abrir este arquivo"),
    ("This document is locked with a password and can't be opened.", "یہ دستاویز پاس ورڈ سے بند ہے اور نہیں کھل سکتی۔", "هذا المستند مقفل بكلمة مرور ولا يمكن فتحه.", "此文档已用密码锁定，无法打开。", "यह दस्तावेज़ पासवर्ड से बंद है और नहीं खुल सकता।", "Este documento está bloqueado con contraseña y no se puede abrir.", "Ce document est verrouillé par un mot de passe et ne peut pas être ouvert.", "Этот документ заблокирован паролем, его нельзя открыть.", "Este documento está protegido por senha e não pode ser aberto."),
    ("The file is damaged or uses a variant Paperwren can't read.", "فائل خراب ہے یا ایسی قسم کی ہے جسے Paperwren نہیں پڑھ سکتا۔", "الملف تالف أو يستخدم صيغة لا يستطيع Paperwren قراءتها.", "文件已损坏，或使用了 Paperwren 无法读取的变体。", "फ़ाइल खराब है या ऐसे रूप में है जिसे Paperwren नहीं पढ़ सकता।", "El archivo está dañado o usa una variante que Paperwren no puede leer.", "Le fichier est endommagé ou utilise une variante que Paperwren ne sait pas lire.", "Файл повреждён или использует вариант формата, который Paperwren не может прочитать.", "O arquivo está danificado ou usa uma variante que o Paperwren não consegue ler."),
    ("No text found", "کوئی متن نہیں ملا", "لم يُعثر على نص", "未找到文本", "कोई टेक्स्ट नहीं मिला", "No se encontró texto", "Aucun texte trouvé", "Текст не найден", "Nenhum texto encontrado"),
    ("This file has no readable text.", "اس فائل میں پڑھنے کے قابل کوئی متن نہیں۔", "هذا الملف لا يحتوي على نص مقروء.", "此文件没有可读的文本。", "इस फ़ाइल में पढ़ने लायक कोई टेक्स्ट नहीं है।", "Este archivo no tiene texto legible.", "Ce fichier ne contient aucun texte lisible.", "В этом файле нет читаемого текста.", "Este arquivo não tem texto legível."),
    ("Show the rest ({n}k more characters)", "باقی دکھائیں (مزید {n} ہزار حروف)", "عرض الباقي ({n} ألف حرف إضافي)", "显示其余部分（还有 {n} 千个字符）", "बाकी दिखाएँ ({n} हज़ार और अक्षर)", "Mostrar el resto ({n} mil caracteres más)", "Afficher la suite ({n} k caractères de plus)", "Показать остальное (ещё {n} тыс. символов)", "Mostrar o restante ({n} mil caracteres a mais)"),
    # ---- sheets ----
    ("{name} (first {shown} of {total} rows)", "{name} ({total} میں سے پہلی {shown} قطاریں)", "{name} (أول {shown} من {total} صف)", "{name}（共 {total} 行，显示前 {shown} 行）", "{name} ({total} में से पहली {shown} पंक्तियाँ)", "{name} (primeras {shown} de {total} filas)", "{name} ({shown} premières lignes sur {total})", "{name} (первые {shown} из {total} строк)", "{name} (primeiras {shown} de {total} linhas)"),
    ("The file is damaged or isn't a valid spreadsheet.", "فائل خراب ہے یا درست اسپریڈشیٹ نہیں۔", "الملف تالف أو ليس جدول بيانات صالحًا.", "文件已损坏或不是有效的电子表格。", "फ़ाइल खराब है या सही स्प्रेडशीट नहीं है।", "El archivo está dañado o no es una hoja de cálculo válida.", "Le fichier est endommagé ou n'est pas un classeur valide.", "Файл повреждён или не является допустимой таблицей.", "O arquivo está danificado ou não é uma planilha válida."),
    ("This workbook has no sheets.", "اس ورک بک میں کوئی شیٹ نہیں۔", "هذا المصنف لا يحتوي على أوراق.", "此工作簿没有工作表。", "इस वर्कबुक में कोई शीट नहीं है।", "Este libro no tiene hojas.", "Ce classeur ne contient aucune feuille.", "В этой книге нет листов.", "Esta pasta de trabalho não tem planilhas."),
    ("Copied", "کاپی ہو گیا", "تم النسخ", "已复制", "कॉपी हो गया", "Copiado", "Copié", "Скопировано", "Copiado"),
    ("Couldn't copy", "کاپی نہیں ہو سکا", "تعذّر النسخ", "无法复制", "कॉपी नहीं हो सका", "No se pudo copiar", "Impossible de copier", "Не удалось скопировать", "Não foi possível copiar"),
    ("Copied {rows} × {cols} cells", "{rows} × {cols} خانے کاپی ہو گئے", "نُسخت {rows} × {cols} خلية", "已复制 {rows} × {cols} 个单元格", "{rows} × {cols} सेल कॉपी हो गए", "Se copiaron {rows} × {cols} celdas", "{rows} × {cols} cellules copiées", "Скопировано ячеек: {rows} × {cols}", "{rows} × {cols} células copiadas"),
    ("Select row {n}", "قطار {n} منتخب کریں", "تحديد الصف {n}", "选择第 {n} 行", "पंक्ति {n} चुनें", "Seleccionar la fila {n}", "Sélectionner la ligne {n}", "Выбрать строку {n}", "Selecionar a linha {n}"),
    ("Select column {letter}", "کالم {letter} منتخب کریں", "تحديد العمود {letter}", "选择 {letter} 列", "कॉलम {letter} चुनें", "Seleccionar la columna {letter}", "Sélectionner la colonne {letter}", "Выбрать столбец {letter}", "Selecionar a coluna {letter}"),
    ("Drag to resize; double-click to fit", "سائز بدلنے کے لیے گھسیٹیں؛ موزوں کرنے کے لیے دو بار کلک کریں", "اسحب لتغيير الحجم؛ انقر مرتين للملاءمة", "拖动以调整大小；双击以自适应", "आकार बदलने के लिए खींचें; फ़िट करने के लिए डबल-क्लिक करें", "Arrastra para cambiar el tamaño; doble clic para ajustar", "Faites glisser pour redimensionner ; double-cliquez pour ajuster", "Перетащите, чтобы изменить размер; дважды щёлкните, чтобы подогнать", "Arraste para redimensionar; clique duas vezes para ajustar"),
    ("No saved result", "کوئی محفوظ نتیجہ نہیں", "لا نتيجة محفوظة", "没有保存的结果", "कोई सहेजा गया नतीजा नहीं", "Sin resultado guardado", "Aucun résultat enregistré", "Нет сохранённого результата", "Nenhum resultado salvo"),
    ("Empty", "خالی", "فارغة", "空", "खाली", "Vacía", "Vide", "Пусто", "Vazia"),
    ("{rows} × {cols} cells", "{rows} × {cols} خانے", "{rows} × {cols} خلية", "{rows} × {cols} 个单元格", "{rows} × {cols} सेल", "{rows} × {cols} celdas", "{rows} × {cols} cellules", "Ячеек: {rows} × {cols}", "{rows} × {cols} células"),
    ("Sum {sum} · Average {average} · Count {count}", "مجموعہ {sum} · اوسط {average} · تعداد {count}", "المجموع {sum} · المتوسط {average} · العدد {count}", "求和 {sum} · 平均值 {average} · 计数 {count}", "योग {sum} · औसत {average} · गिनती {count}", "Suma {sum} · Promedio {average} · Recuento {count}", "Somme {sum} · Moyenne {average} · Nombre {count}", "Сумма {sum} · Среднее {average} · Количество {count}", "Soma {sum} · Média {average} · Contagem {count}"),
    ("Copy value", "قدر کاپی کریں", "نسخ القيمة", "复制值", "मान कॉपी करें", "Copiar valor", "Copier la valeur", "Копировать значение", "Copiar valor"),
    ("Copy cells", "خانے کاپی کریں", "نسخ الخلايا", "复制单元格", "सेल कॉपी करें", "Copiar celdas", "Copier les cellules", "Копировать ячейки", "Copiar células"),
    ("{rows} rows · {cols} columns", "{rows} قطاریں · {cols} کالم", "{rows} صف · {cols} عمود", "{rows} 行 · {cols} 列", "{rows} पंक्तियाँ · {cols} कॉलम", "{rows} filas · {cols} columnas", "{rows} lignes · {cols} colonnes", "Строк: {rows} · столбцов: {cols}", "{rows} linhas · {cols} colunas"),
    ("Opening spreadsheet", "اسپریڈشیٹ کھل رہی ہے", "جارٍ فتح جدول البيانات", "正在打开电子表格", "स्प्रेडशीट खुल रही है", "Abriendo hoja de cálculo", "Ouverture du classeur", "Открывается таблица", "Abrindo planilha"),
    ("Can't show this spreadsheet", "یہ اسپریڈشیٹ نہیں دکھائی جا سکتی", "تعذّر عرض جدول البيانات هذا", "无法显示此电子表格", "यह स्प्रेडशीट दिखाई नहीं जा सकती", "No se puede mostrar esta hoja de cálculo", "Impossible d'afficher ce classeur", "Не удаётся показать эту таблицу", "Não é possível mostrar esta planilha"),
    # ---- slides ----
    ("Slide {n} of {total}", "سلائیڈ {n} از {total}", "الشريحة {n} من {total}", "第 {n} 张，共 {total} 张", "स्लाइड {n}, कुल {total}", "Diapositiva {n} de {total}", "Diapositive {n} sur {total}", "Слайд {n} из {total}", "Slide {n} de {total}"),
    ("Previous slide", "پچھلی سلائیڈ", "الشريحة السابقة", "上一张幻灯片", "पिछली स्लाइड", "Diapositiva anterior", "Diapositive précédente", "Предыдущий слайд", "Slide anterior"),
    ("Next slide", "اگلی سلائیڈ", "الشريحة التالية", "下一张幻灯片", "अगली स्लाइड", "Diapositiva siguiente", "Diapositive suivante", "Следующий слайд", "Próximo slide"),
    ("Leave full screen", "پوری اسکرین سے نکلیں", "الخروج من ملء الشاشة", "退出全屏", "फ़ुल स्क्रीन से बाहर निकलें", "Salir de pantalla completa", "Quitter le plein écran", "Выйти из полноэкранного режима", "Sair da tela cheia"),
    ("Hide speaker notes", "مقرر کے نوٹس چھپائیں", "إخفاء ملاحظات المحاضر", "隐藏演讲者备注", "वक्ता के नोट छिपाएँ", "Ocultar las notas del orador", "Masquer les notes de l'orateur", "Скрыть заметки докладчика", "Ocultar as notas do apresentador"),
    ("Show speaker notes", "مقرر کے نوٹس دکھائیں", "إظهار ملاحظات المحاضر", "显示演讲者备注", "वक्ता के नोट दिखाएँ", "Mostrar las notas del orador", "Afficher les notes de l'orateur", "Показать заметки докладчика", "Mostrar as notas do apresentador"),
    ("Full screen", "پوری اسکرین", "ملء الشاشة", "全屏", "फ़ुल स्क्रीन", "Pantalla completa", "Plein écran", "Полноэкранный режим", "Tela cheia"),
    ("Opening presentation", "پریزنٹیشن کھل رہی ہے", "جارٍ فتح العرض التقديمي", "正在打开演示文稿", "प्रस्तुति खुल रही है", "Abriendo presentación", "Ouverture de la présentation", "Открывается презентация", "Abrindo apresentação"),
    ("This presentation has no slides", "اس پریزنٹیشن میں کوئی سلائیڈ نہیں", "هذا العرض لا يحتوي على شرائح", "此演示文稿没有幻灯片", "इस प्रस्तुति में कोई स्लाइड नहीं है", "Esta presentación no tiene diapositivas", "Cette présentation ne contient aucune diapositive", "В этой презентации нет слайдов", "Esta apresentação não tem slides"),
    ("This deck's layout couldn't be read; showing its text.", "اس پریزنٹیشن کا خاکہ نہیں پڑھا جا سکا؛ اس کا متن دکھایا جا رہا ہے۔", "تعذّرت قراءة تخطيط هذا العرض؛ يُعرض نصّه.", "无法读取此演示文稿的布局；正在显示其文本。", "इस प्रस्तुति का लेआउट पढ़ा नहीं जा सका; इसका टेक्स्ट दिखाया जा रहा है।", "No se pudo leer el diseño de esta presentación; se muestra su texto.", "La mise en page de cette présentation n'a pas pu être lue ; son texte est affiché.", "Не удалось прочитать разметку этой презентации; показан её текст.", "Não foi possível ler o layout desta apresentação; mostrando o texto dela."),
    ("Can't open this presentation", "یہ پریزنٹیشن نہیں کھل سکتی", "تعذّر فتح هذا العرض التقديمي", "无法打开此演示文稿", "यह प्रस्तुति नहीं खुल सकती", "No se puede abrir esta presentación", "Impossible d'ouvrir cette présentation", "Не удаётся открыть эту презентацию", "Não é possível abrir esta apresentação"),
    ("This presentation is locked with a password and can't be opened.", "یہ پریزنٹیشن پاس ورڈ سے بند ہے اور نہیں کھل سکتی۔", "هذا العرض مقفل بكلمة مرور ولا يمكن فتحه.", "此演示文稿已用密码锁定，无法打开。", "यह प्रस्तुति पासवर्ड से बंद है और नहीं खुल सकती।", "Esta presentación está bloqueada con contraseña y no se puede abrir.", "Cette présentation est verrouillée par un mot de passe et ne peut pas être ouverte.", "Эта презентация заблокирована паролем, её нельзя открыть.", "Esta apresentação está protegida por senha e não pode ser aberta."),
    ("The file is damaged or isn't a valid presentation.", "فائل خراب ہے یا درست پریزنٹیشن نہیں۔", "الملف تالف أو ليس عرضًا تقديميًا صالحًا.", "文件已损坏或不是有效的演示文稿。", "फ़ाइल खराब है या सही प्रस्तुति नहीं है।", "El archivo está dañado o no es una presentación válida.", "Le fichier est endommagé ou n'est pas une présentation valide.", "Файл повреждён или не является допустимой презентацией.", "O arquivo está danificado ou não é uma apresentação válida."),
    # ---- pictures, drop ----
    ("Fit", "موزوں", "ملاءمة", "适合", "फ़िट", "Ajustar", "Ajuster", "Вписать", "Ajustar"),
    ("Fit to screen", "اسکرین کے مطابق", "ملاءمة الشاشة", "适合屏幕", "स्क्रीन के अनुसार", "Ajustar a la pantalla", "Ajuster à l'écran", "Вписать в экран", "Ajustar à tela"),
    ("Can't show this picture", "یہ تصویر نہیں دکھائی جا سکتی", "تعذّر عرض هذه الصورة", "无法显示此图片", "यह चित्र दिखाया नहीं जा सकता", "No se puede mostrar esta imagen", "Impossible d'afficher cette image", "Не удаётся показать это изображение", "Não é possível mostrar esta imagem"),
    ("The file is damaged or isn't a picture format Paperwren shows.", "فائل خراب ہے یا ایسا تصویری فارمیٹ نہیں جو Paperwren دکھاتا ہے۔", "الملف تالف أو ليس بصيغة صور يعرضها Paperwren.", "文件已损坏，或不是 Paperwren 可显示的图片格式。", "फ़ाइल खराब है या ऐसा चित्र फ़ॉर्मेट नहीं है जिसे Paperwren दिखाता है।", "El archivo está dañado o no es un formato de imagen que Paperwren muestre.", "Le fichier est endommagé ou n'est pas un format d'image que Paperwren affiche.", "Файл повреждён или имеет формат изображения, который Paperwren не показывает.", "O arquivo está danificado ou não é um formato de imagem que o Paperwren mostra."),
    ("Drop to open", "کھولنے کے لیے چھوڑیں", "أفلت للفتح", "松开以打开", "खोलने के लिए छोड़ें", "Suelta para abrir", "Déposez pour ouvrir", "Отпустите, чтобы открыть", "Solte para abrir"),
    ("Documents, books, pictures and text files", "دستاویزات، کتابیں، تصاویر اور متنی فائلیں", "المستندات والكتب والصور والملفات النصية", "文档、电子书、图片和文本文件", "दस्तावेज़, किताबें, चित्र और टेक्स्ट फ़ाइलें", "Documentos, libros, imágenes y archivos de texto", "Documents, livres, images et fichiers texte", "Документы, книги, изображения и текстовые файлы", "Documentos, livros, imagens e arquivos de texto"),
    ("Open a document", "دستاویز کھولیں", "فتح مستند", "打开文档", "दस्तावेज़ खोलें", "Abrir un documento", "Ouvrir un document", "Открыть документ", "Abrir um documento"),
    ("Choose a folder to browse", "دیکھنے کے لیے فولڈر منتخب کریں", "اختر مجلدًا لتصفحه", "选择要浏览的文件夹", "देखने के लिए फ़ोल्डर चुनें", "Elige una carpeta para explorar", "Choisissez un dossier à parcourir", "Выберите папку для просмотра", "Escolha uma pasta para explorar"),
    ("The small, quiet way to open every document on your device.", "اپنے ڈیوائس پر ہر دستاویز کھولنے کا چھوٹا اور پرسکون طریقہ۔", "الطريقة الصغيرة الهادئة لفتح كل مستند على جهازك.", "在设备上打开每一份文档的小巧、安静的方式。", "अपने डिवाइस पर हर दस्तावेज़ खोलने का छोटा और शांत तरीका।", "La forma pequeña y tranquila de abrir cualquier documento en tu dispositivo.", "La façon simple et discrète d'ouvrir tous les documents sur votre appareil.", "Небольшой и тихий способ открыть любой документ на вашем устройстве.", "O jeito pequeno e tranquilo de abrir todos os documentos do seu dispositivo."),
    ("No internet, no accounts, no ads. Your files never leave your device.", "نہ انٹرنیٹ، نہ اکاؤنٹ، نہ اشتہار۔ آپ کی فائلیں کبھی آپ کے ڈیوائس سے باہر نہیں جاتیں۔", "لا إنترنت ولا حسابات ولا إعلانات. ملفاتك لا تغادر جهازك أبدًا.", "不联网、无账号、无广告。你的文件永远不会离开设备。", "न इंटरनेट, न खाता, न विज्ञापन। आपकी फ़ाइलें कभी आपके डिवाइस से बाहर नहीं जातीं।", "Sin internet, sin cuentas, sin anuncios. Tus archivos nunca salen de tu dispositivo.", "Pas d'internet, pas de compte, pas de publicité. Vos fichiers ne quittent jamais votre appareil.", "Без интернета, без аккаунтов, без рекламы. Ваши файлы никогда не покидают устройство.", "Sem internet, sem contas, sem anúncios. Seus arquivos nunca saem do seu dispositivo."),
    ("Each theme has its own calm colour. Auto follows your device: Light by day, Dark at night.", "ہر تھیم کا اپنا پرسکون رنگ ہے۔ خودکار آپ کے ڈیوائس کے مطابق چلتا ہے: دن میں ہلکا، رات میں گہرا۔", "لكل سمة لونها الهادئ. «تلقائي» يتبع جهازك: فاتح نهارًا وداكن ليلًا.", "每个主题都有自己柔和的颜色。“自动”跟随设备：白天浅色，夜晚深色。", "हर थीम का अपना शांत रंग है। स्वचालित आपके डिवाइस के अनुसार चलता है: दिन में हल्का, रात में गहरा।", "Cada tema tiene su propio color sereno. Automático sigue a tu dispositivo: Claro de día, Oscuro de noche.", "Chaque thème a sa propre couleur apaisante. Auto suit votre appareil : Clair le jour, Sombre la nuit.", "У каждой темы свой спокойный цвет. Авто следует за устройством: Светлый днём, Тёмный ночью.", "Cada tema tem sua própria cor tranquila. O Auto acompanha o seu dispositivo: Claro de dia, Escuro à noite."),
    ("Same as the device", "ڈیوائس کے مطابق", "مثل الجهاز", "跟随设备", "डिवाइस के अनुसार", "Igual que el dispositivo", "Comme l'appareil", "Как на устройстве", "Igual ao dispositivo"),
    ("Paperwren keeps up to {n} folders. Remove one to add another.", "Paperwren زیادہ سے زیادہ {n} فولڈر رکھتا ہے۔ نیا شامل کرنے کے لیے ایک ہٹائیں۔", "يحتفظ Paperwren بما يصل إلى {n} مجلدًا. أزل واحدًا لإضافة آخر.", "Paperwren 最多保留 {n} 个文件夹。请先移除一个再添加。", "Paperwren अधिकतम {n} फ़ोल्डर रखता है। नया जोड़ने के लिए एक हटाएँ।", "Paperwren guarda hasta {n} carpetas. Quita una para añadir otra.", "Paperwren garde jusqu'à {n} dossiers. Retirez-en un pour en ajouter un autre.", "Paperwren хранит не более {n} папок. Уберите одну, чтобы добавить другую.", "O Paperwren mantém até {n} pastas. Remova uma para adicionar outra."),
    ("Only the first {n} rows are shown.", "صرف پہلی {n} قطاریں دکھائی جا رہی ہیں۔", "تُعرض أول {n} صف فقط.", "仅显示前 {n} 行。", "केवल पहली {n} पंक्तियाँ दिखाई जा रही हैं।", "Solo se muestran las primeras {n} filas.", "Seules les {n} premières lignes sont affichées.", "Показаны только первые строки: {n}.", "Somente as primeiras {n} linhas são exibidas."),
    ("Only the first {n} columns are shown.", "صرف پہلے {n} کالم دکھائے جا رہے ہیں۔", "تُعرض أول {n} عمود فقط.", "仅显示前 {n} 列。", "केवल पहले {n} कॉलम दिखाए जा रहे हैं।", "Solo se muestran las primeras {n} columnas.", "Seules les {n} premières colonnes sont affichées.", "Показаны только первые столбцы: {n}.", "Somente as primeiras {n} colunas são exibidas."),
    ("Link in this document", "اس دستاویز میں لنک", "رابط في هذا المستند", "此文档中的链接", "इस दस्तावेज़ में लिंक", "Enlace en este documento", "Lien dans ce document", "Ссылка в этом документе", "Link neste documento"),
    ("Paperwren doesn't open web pages. Copy the address to open it in your browser.", "Paperwren ویب صفحات نہیں کھولتا۔ پتہ کاپی کریں اور اپنے براؤزر میں کھولیں۔", "Paperwren لا يفتح صفحات الويب. انسخ العنوان لفتحه في متصفحك.", "Paperwren 不会打开网页。请复制地址，在浏览器中打开。", "Paperwren वेब पेज नहीं खोलता। पता कॉपी करके अपने ब्राउज़र में खोलें।", "Paperwren no abre páginas web. Copia la dirección para abrirla en tu navegador.", "Paperwren n'ouvre pas de pages web. Copiez l'adresse pour l'ouvrir dans votre navigateur.", "Paperwren не открывает веб-страницы. Скопируйте адрес, чтобы открыть его в браузере.", "O Paperwren não abre páginas da web. Copie o endereço para abri-lo no seu navegador."),
    ("Copy link", "لنک کاپی کریں", "نسخ الرابط", "复制链接", "लिंक कॉपी करें", "Copiar enlace", "Copier le lien", "Копировать ссылку", "Copiar link"),
    ("Link copied", "لنک کاپی ہو گیا", "نُسخ الرابط", "已复制链接", "लिंक कॉपी हो गया", "Enlace copiado", "Lien copié", "Ссылка скопирована", "Link copiado"),
    ("Privacy policy", "رازداری پالیسی", "سياسة الخصوصية", "隐私政策", "गोपनीयता नीति", "Política de privacidad", "Politique de confidentialité", "Политика конфиденциальности", "Política de privacidade"),
    ("Show password", "پاس ورڈ دکھائیں", "إظهار كلمة المرور", "显示密码", "पासवर्ड दिखाएँ", "Mostrar contraseña", "Afficher le mot de passe", "Показать пароль", "Mostrar senha"),
    ("Hide password", "پاس ورڈ چھپائیں", "إخفاء كلمة المرور", "隐藏密码", "पासवर्ड छिपाएँ", "Ocultar contraseña", "Masquer le mot de passe", "Скрыть пароль", "Ocultar senha"),
    ("Go to cell", "خانے پر جائیں", "الانتقال إلى خلية", "转到单元格", "सेल पर जाएँ", "Ir a la celda", "Aller à la cellule", "Перейти к ячейке", "Ir para a célula"),
    ("Cell, for example B12", "خانہ، مثلاً B12", "خلية، مثل B12", "单元格，例如 B12", "सेल, जैसे B12", "Celda, por ejemplo B12", "Cellule, par exemple B12", "Ячейка, например B12", "Célula, por exemplo B12"),
    ("No cell {cell} on this sheet", "اس شیٹ میں خانہ {cell} نہیں ہے", "لا توجد خلية {cell} في هذه الورقة", "此工作表中没有单元格 {cell}", "इस शीट में सेल {cell} नहीं है", "No hay celda {cell} en esta hoja", "Pas de cellule {cell} dans cette feuille", "На этом листе нет ячейки {cell}", "Não há a célula {cell} nesta planilha"),
    ("Sort A to Z", "الف سے ی تک ترتیب دیں", "فرز من أ إلى ي", "从 A 到 Z 排序", "A से Z क्रम में लगाएँ", "Ordenar de la A a la Z", "Trier de A à Z", "Сортировать от А до Я", "Ordenar de A a Z"),
    ("Sort Z to A", "ی سے الف تک ترتیب دیں", "فرز من ي إلى أ", "从 Z 到 A 排序", "Z से A क्रम में लगाएँ", "Ordenar de la Z a la A", "Trier de Z à A", "Сортировать от Я до А", "Ordenar de Z a A"),
    ("Filter by this column", "اس کالم سے چھانٹیں", "التصفية حسب هذا العمود", "按此列筛选", "इस कॉलम से छाँटें", "Filtrar por esta columna", "Filtrer selon cette colonne", "Фильтр по этому столбцу", "Filtrar por esta coluna"),
    ("Filter", "چھانٹیں", "تصفية", "筛选", "छाँटें", "Filtrar", "Filtrer", "Фильтр", "Filtrar"),
    ("Show every row", "تمام قطاریں دکھائیں", "إظهار كل الصفوف", "显示所有行", "सभी पंक्तियाँ दिखाएँ", "Mostrar todas las filas", "Afficher toutes les lignes", "Показать все строки", "Mostrar todas as linhas"),
    ("Pick a cell in the column first", "پہلے کالم کا کوئی خانہ چنیں", "اختر خلية في العمود أولًا", "请先选择该列中的一个单元格", "पहले कॉलम का कोई सेल चुनें", "Elige primero una celda de la columna", "Choisissez d'abord une cellule de la colonne", "Сначала выберите ячейку в столбце", "Escolha primeiro uma célula da coluna"),
    ("Column {col}", "کالم {col}", "العمود {col}", "第 {col} 列", "कॉलम {col}", "Columna {col}", "Colonne {col}", "Столбец {col}", "Coluna {col}"),
    ("Sorted by column {col}", "کالم {col} کے لحاظ سے ترتیب", "مرتّب حسب العمود {col}", "已按第 {col} 列排序", "कॉलम {col} के अनुसार क्रम में", "Ordenado por la columna {col}", "Trié selon la colonne {col}", "Отсортировано по столбцу {col}", "Ordenado pela coluna {col}"),
    ("Showing {shown} of {total} rows", "{total} میں سے {shown} قطاریں دکھائی جا رہی ہیں", "يُعرض {shown} من {total} صفًا", "显示 {total} 行中的 {shown} 行", "{total} में से {shown} पंक्तियाँ दिख रही हैं", "Se muestran {shown} de {total} filas", "{shown} lignes affichées sur {total}", "Показано строк: {shown} из {total}", "Mostrando {shown} de {total} linhas"),
    ("Show only the rows whose cell in column {col} holds:", "صرف وہ قطاریں دکھائیں جن کے کالم {col} کے خانے میں یہ ہو:", "إظهار الصفوف التي تحتوي خليتها في العمود {col} على:", "仅显示第 {col} 列单元格包含以下内容的行：", "केवल वे पंक्तियाँ दिखाएँ जिनके कॉलम {col} के सेल में यह हो:", "Mostrar solo las filas cuya celda de la columna {col} contiene:", "Afficher seulement les lignes dont la cellule de la colonne {col} contient :", "Показать только строки, в которых ячейка столбца {col} содержит:", "Mostrar somente as linhas cuja célula na coluna {col} contém:"),
    ("Gridlines", "گرڈ لائنیں", "خطوط الشبكة", "网格线", "ग्रिड लाइनें", "Líneas de cuadrícula", "Quadrillage", "Линии сетки", "Linhas de grade"),
    ("Sort", "ترتیب دیں", "فرز", "排序", "क्रम बदलें", "Ordenar", "Trier", "Сортировка", "Ordenar"),
    ("Sort by", "ترتیب بلحاظ", "فرز حسب", "排序方式", "इसके अनुसार क्रम", "Ordenar por", "Trier par", "Сортировать по", "Ordenar por"),
    ("Last opened", "آخری بار کھولی گئی", "آخر فتح", "上次打开", "पिछली बार खोली गई", "Última apertura", "Dernière ouverture", "Последнее открытие", "Aberto por último"),
    ("Show {n} more", "مزید {n} دکھائیں", "عرض {n} أخرى", "再显示 {n} 个", "{n} और दिखाएँ", "Mostrar {n} más", "Afficher {n} de plus", "Показать ещё {n}", "Mostrar mais {n}"),
    # ---- desktop: window, side panel, menus ----
    ("Minimise", "چھوٹا کریں", "تصغير", "最小化", "छोटा करें", "Minimizar", "Réduire", "Свернуть", "Minimizar"),
    ("Maximise", "ونڈو بڑی کریں", "تكبير النافذة", "最大化", "विंडो बड़ी करें", "Maximizar", "Agrandir", "Развернуть", "Maximizar"),
    ("Restore", "بحال کریں", "استعادة", "还原", "पहले जैसा करें", "Restaurar", "Restaurer", "Восстановить", "Restaurar"),
    ("Close window", "ونڈو بند کریں", "إغلاق النافذة", "关闭窗口", "विंडो बंद करें", "Cerrar ventana", "Fermer la fenêtre", "Закрыть окно", "Fechar janela"),
    ("Show side panel", "سائیڈ پینل دکھائیں", "إظهار اللوحة الجانبية", "显示侧边栏", "साइड पैनल दिखाएँ", "Mostrar el panel lateral", "Afficher le panneau latéral", "Показать боковую панель", "Mostrar o painel lateral"),
    ("Hide side panel", "سائیڈ پینل چھپائیں", "إخفاء اللوحة الجانبية", "隐藏侧边栏", "साइड पैनल छिपाएँ", "Ocultar el panel lateral", "Masquer le panneau latéral", "Скрыть боковую панель", "Ocultar o painel lateral"),
    ("Close side panel", "سائیڈ پینل بند کریں", "إغلاق اللوحة الجانبية", "关闭侧边栏", "साइड पैनल बंद करें", "Cerrar el panel lateral", "Fermer le panneau latéral", "Закрыть боковую панель", "Fechar o painel lateral"),
    ("Zoom", "زوم", "التكبير", "缩放", "ज़ूम", "Zoom", "Zoom", "Масштаб", "Zoom"),
    ("Selected text", "منتخب متن", "النص المحدد", "所选文本", "चुना हुआ टेक्स्ट", "Texto seleccionado", "Texte sélectionné", "Выделенный текст", "Texto selecionado"),
    ("Copy", "کاپی کریں", "نسخ", "复制", "कॉपी करें", "Copiar", "Copier", "Копировать", "Copiar"),
    ("Select all", "سب منتخب کریں", "تحديد الكل", "全选", "सभी चुनें", "Seleccionar todo", "Tout sélectionner", "Выделить всё", "Selecionar tudo"),
    ("Find this text", "یہ متن تلاش کریں", "البحث عن هذا النص", "查找此文本", "यह टेक्स्ट खोजें", "Buscar este texto", "Rechercher ce texte", "Найти этот текст", "Buscar este texto"),
    ("Drop a file anywhere on this window, or press Ctrl+O.", "فائل اس ونڈو پر کہیں بھی چھوڑیں، یا Ctrl+O دبائیں۔", "أفلت ملفًا في أي مكان من هذه النافذة، أو اضغط Ctrl+O.", "将文件拖放到此窗口的任意位置，或按 Ctrl+O。", "फ़ाइल को इस विंडो पर कहीं भी छोड़ें, या Ctrl+O दबाएँ।", "Suelta un archivo en cualquier parte de esta ventana o pulsa Ctrl+O.", "Déposez un fichier n'importe où dans cette fenêtre, ou appuyez sur Ctrl+O.", "Перетащите файл в любое место этого окна или нажмите Ctrl+O.", "Solte um arquivo em qualquer lugar desta janela ou pressione Ctrl+O."),
    ("Keyboard", "کی بورڈ", "لوحة المفاتيح", "键盘", "कीबोर्ड", "Teclado", "Clavier", "Клавиатура", "Teclado"),
    ("Open a file", "فائل کھولیں", "فتح ملف", "打开文件", "फ़ाइल खोलें", "Abrir un archivo", "Ouvrir un fichier", "Открыть файл", "Abrir um arquivo"),
    ("Close the document", "دستاویز بند کریں", "إغلاق المستند", "关闭文档", "दस्तावेज़ बंद करें", "Cerrar el documento", "Fermer le document", "Закрыть документ", "Fechar o documento"),
    ("Find in the document", "دستاویز میں تلاش کریں", "البحث في المستند", "在文档中查找", "दस्तावेज़ में खोजें", "Buscar en el documento", "Rechercher dans le document", "Найти в документе", "Buscar no documento"),
    ("Next and previous match", "اگلا اور پچھلا نتیجہ", "النتيجة التالية والسابقة", "下一个和上一个匹配项", "अगला और पिछला मिलान", "Coincidencia siguiente y anterior", "Résultat suivant et précédent", "Следующее и предыдущее совпадение", "Resultado seguinte e anterior"),
    ("Scroll a screen at a time", "ایک وقت میں ایک اسکرین سکرول کریں", "التمرير شاشة في كل مرة", "一次滚动一屏", "एक बार में एक स्क्रीन स्क्रॉल करें", "Desplazarse una pantalla cada vez", "Faire défiler un écran à la fois", "Прокрутка на один экран", "Rolar uma tela por vez"),
    ("The start and the end of the document", "دستاویز کا آغاز اور اختتام", "بداية المستند ونهايته", "文档的开头和结尾", "दस्तावेज़ की शुरुआत और अंत", "El principio y el final del documento", "Le début et la fin du document", "Начало и конец документа", "O início e o fim do documento"),
    ("Start a slide show", "سلائیڈ شو شروع کریں", "بدء عرض الشرائح", "开始幻灯片放映", "स्लाइड शो शुरू करें", "Iniciar una presentación", "Lancer un diaporama", "Начать показ слайдов", "Iniciar uma apresentação de slides"),
    ("The previous and the next sheet", "پچھلی اور اگلی شیٹ", "الورقة السابقة والتالية", "上一个和下一个工作表", "पिछली और अगली शीट", "La hoja anterior y la siguiente", "La feuille précédente et suivante", "Предыдущий и следующий лист", "A planilha anterior e a próxima"),
    ("To open documents with Paperwren by a double-click, choose it in Windows Settings, under Apps, Default apps.", "ڈبل کلک سے دستاویزات Paperwren میں کھولنے کے لیے، اسے Windows کی ترتیبات میں Apps، پھر Default apps کے تحت منتخب کریں۔", "لفتح المستندات في Paperwren بالنقر المزدوج، اختره في إعدادات Windows ضمن التطبيقات، ثم التطبيقات الافتراضية.", "要通过双击用 Paperwren 打开文档，请在 Windows 设置的“应用”>“默认应用”中选择它。", "डबल-क्लिक से दस्तावेज़ Paperwren में खोलने के लिए, इसे Windows सेटिंग में ऐप्स, फिर डिफ़ॉल्ट ऐप्स के अंतर्गत चुनें।", "Para abrir documentos con Paperwren con un doble clic, elígelo en la Configuración de Windows, en Aplicaciones, Aplicaciones predeterminadas.", "Pour ouvrir des documents avec Paperwren d'un double-clic, choisissez-le dans les Paramètres de Windows, sous Applications, Applications par défaut.", "Чтобы открывать документы в Paperwren двойным щелчком, выберите его в параметрах Windows: Приложения, Приложения по умолчанию.", "Para abrir documentos com o Paperwren com um clique duplo, escolha-o nas Configurações do Windows, em Aplicativos, Aplicativos padrão."),
    ("To open documents with Paperwren by a double-click, select one in Finder, choose File, then Get Info, and pick Paperwren under Open with.", "ڈبل کلک سے دستاویزات Paperwren میں کھولنے کے لیے، Finder میں کوئی دستاویز منتخب کریں، File پھر Get Info چنیں، اور Open with کے تحت Paperwren منتخب کریں۔", "لفتح المستندات في Paperwren بالنقر المزدوج، حدّد مستندًا في Finder، واختر ملف ثم إحضار المعلومات، ثم اختر Paperwren ضمن «فتح باستخدام».", "要通过双击用 Paperwren 打开文档，请在“访达”中选中一个文档，选取“文件”>“显示简介”，然后在“打开方式”下选择 Paperwren。", "डबल-क्लिक से दस्तावेज़ Paperwren में खोलने के लिए, Finder में कोई दस्तावेज़ चुनें, फ़ाइल, फिर जानकारी पाएँ चुनें, और इसके साथ खोलें के अंतर्गत Paperwren चुनें।", "Para abrir documentos con Paperwren con un doble clic, selecciona uno en el Finder, elige Archivo, Obtener información, y escoge Paperwren en Abrir con.", "Pour ouvrir des documents avec Paperwren d'un double-clic, sélectionnez-en un dans le Finder, choisissez Fichier, Lire les informations, puis Paperwren sous Ouvrir avec.", "Чтобы открывать документы в Paperwren двойным щелчком, выберите один из них в Finder, затем «Файл», «Свойства» и укажите Paperwren в списке «Открывать в программе».", "Para abrir documentos com o Paperwren com um clique duplo, selecione um no Finder, escolha Arquivo, depois Obter Informações, e escolha Paperwren em Abrir com."),
    # ---- the Mac's menu bar ----
    ("File", "فائل", "ملف", "文件", "फ़ाइल", "Archivo", "Fichier", "Файл", "Arquivo"),
    ("Edit", "ترمیم", "تحرير", "编辑", "संपादन", "Edición", "Édition", "Правка", "Editar"),
    ("View", "منظر", "عرض", "显示", "दृश्य", "Visualización", "Présentation", "Вид", "Visualizar"),
    ("Window", "ونڈو", "نافذة", "窗口", "विंडो", "Ventana", "Fenêtre", "Окно", "Janela"),
    ("About Paperwren", "Paperwren کا تعارف", "حول Paperwren", "关于 Paperwren", "Paperwren का परिचय", "Acerca de Paperwren", "À propos de Paperwren", "О Paperwren", "Sobre o Paperwren"),
    ("Services", "سروسز", "الخدمات", "服务", "सेवाएँ", "Servicios", "Services", "Службы", "Serviços"),
    ("Hide Paperwren", "Paperwren چھپائیں", "إخفاء Paperwren", "隐藏 Paperwren", "Paperwren छिपाएँ", "Ocultar Paperwren", "Masquer Paperwren", "Скрыть Paperwren", "Ocultar o Paperwren"),
    ("Hide others", "دوسرے چھپائیں", "إخفاء الآخرين", "隐藏其他", "अन्य छिपाएँ", "Ocultar otros", "Masquer les autres", "Скрыть остальные", "Ocultar outros"),
    ("Show all", "سب دکھائیں", "إظهار الكل", "全部显示", "सभी दिखाएँ", "Mostrar todo", "Tout afficher", "Показать все", "Mostrar tudo"),
    ("Quit Paperwren", "Paperwren بند کریں", "إنهاء Paperwren", "退出 Paperwren", "Paperwren बंद करें", "Salir de Paperwren", "Quitter Paperwren", "Завершить Paperwren", "Encerrar o Paperwren"),
    ("Redo", "دوبارہ کریں", "إعادة", "重做", "फिर से करें", "Rehacer", "Rétablir", "Повторить", "Refazer"),
    ("Cut", "کاٹیں", "قص", "剪切", "काटें", "Cortar", "Couper", "Вырезать", "Recortar"),
    ("Paste", "چسپاں کریں", "لصق", "粘贴", "पेस्ट करें", "Pegar", "Coller", "Вставить", "Colar"),
    ("Minimize", "چھوٹا کریں", "تصغير", "最小化", "छोटा करें", "Minimizar", "Réduire", "Свернуть", "Minimizar"),
    ("Couldn't start printing", "پرنٹنگ شروع نہیں ہو سکی", "تعذّر بدء الطباعة", "无法开始打印", "प्रिंटिंग शुरू नहीं हो सकी", "No se pudo iniciar la impresión", "Impossible de lancer l'impression", "Не удалось начать печать", "Não foi possível iniciar a impressão"),
    ("Couldn't open that file", "وہ فائل نہیں کھل سکی", "تعذّر فتح ذلك الملف", "无法打开该文件", "वह फ़ाइल नहीं खुल सकी", "No se pudo abrir ese archivo", "Impossible d'ouvrir ce fichier", "Не удалось открыть этот файл", "Não foi possível abrir esse arquivo"),
    # ---- viewers: slides, reading view, pictures, text ----
    ("Go to slide", "سلائیڈ پر جائیں", "الانتقال إلى شريحة", "前往幻灯片", "स्लाइड पर जाएँ", "Ir a la diapositiva", "Aller à la diapositive", "Перейти к слайду", "Ir para o slide"),
    ("Slide number, 1 to {pages}", "سلائیڈ نمبر، 1 سے {pages} تک", "رقم الشريحة، من 1 إلى {pages}", "幻灯片编号，1 到 {pages}", "स्लाइड संख्या, 1 से {pages} तक", "Número de diapositiva, de 1 a {pages}", "Numéro de diapositive, de 1 à {pages}", "Номер слайда, от 1 до {pages}", "Número do slide, de 1 a {pages}"),
    ("Slide {page} of {pages}. Go to slide", "سلائیڈ {page}، کل {pages}۔ سلائیڈ پر جائیں", "الشريحة {page} من {pages}. الانتقال إلى شريحة", "第 {page} 张，共 {pages} 张。前往幻灯片", "स्लाइड {page}, कुल {pages}। स्लाइड पर जाएँ", "Diapositiva {page} de {pages}. Ir a la diapositiva", "Diapositive {page} sur {pages}. Aller à la diapositive", "Слайд {page} из {pages}. Перейти к слайду", "Slide {page} de {pages}. Ir para o slide"),
    ("All slides", "تمام سلائیڈز", "كل الشرائح", "所有幻灯片", "सभी स्लाइड", "Todas las diapositivas", "Toutes les diapositives", "Все слайды", "Todos os slides"),
    ("Slide show", "سلائیڈ شو", "عرض الشرائح", "幻灯片放映", "स्लाइड शो", "Presentación", "Diaporama", "Показ слайдов", "Apresentação de slides"),
    ("Hidden slide", "چھپی ہوئی سلائیڈ", "شريحة مخفية", "隐藏的幻灯片", "छिपी हुई स्लाइड", "Diapositiva oculta", "Diapositive masquée", "Скрытый слайд", "Slide oculto"),
    ("No notes for this slide", "اس سلائیڈ کے لیے کوئی نوٹس نہیں", "لا توجد ملاحظات لهذه الشريحة", "此幻灯片没有备注", "इस स्लाइड के लिए कोई नोट नहीं", "No hay notas para esta diapositiva", "Aucune note pour cette diapositive", "Для этого слайда нет заметок", "Nenhuma nota para este slide"),
    ("Reading view", "مطالعے کا منظر", "عرض القراءة", "阅读视图", "रीडिंग व्यू", "Vista de lectura", "Mode lecture", "Режим чтения", "Modo de leitura"),
    ("Text flows to the width of the screen", "متن اسکرین کی چوڑائی کے مطابق ڈھل جاتا ہے", "ينساب النص بعرض الشاشة", "文字按屏幕宽度重排", "टेक्स्ट स्क्रीन की चौड़ाई के अनुसार ढल जाता है", "El texto se ajusta al ancho de la pantalla", "Le texte s'adapte à la largeur de l'écran", "Текст подстраивается под ширину экрана", "O texto se ajusta à largura da tela"),
    ("This document has no headings", "اس دستاویز میں کوئی سرخی نہیں", "لا يحتوي هذا المستند على عناوين", "此文档没有标题", "इस दस्तावेज़ में कोई शीर्षक नहीं है", "Este documento no tiene títulos", "Ce document n'a pas de titres", "В этом документе нет заголовков", "Este documento não tem títulos"),
    ("Show comments", "تبصرے دکھائیں", "إظهار التعليقات", "显示批注", "टिप्पणियाँ दिखाएँ", "Mostrar comentarios", "Afficher les commentaires", "Показать комментарии", "Mostrar comentários"),
    ("Rotate left", "بائیں گھمائیں", "تدوير لليسار", "向左旋转", "बाएँ घुमाएँ", "Girar a la izquierda", "Pivoter à gauche", "Повернуть влево", "Girar para a esquerda"),
    ("Previous picture", "پچھلی تصویر", "الصورة السابقة", "上一张图片", "पिछला चित्र", "Imagen anterior", "Image précédente", "Предыдущее изображение", "Imagem anterior"),
    ("Next picture", "اگلی تصویر", "الصورة التالية", "下一张图片", "अगला चित्र", "Imagen siguiente", "Image suivante", "Следующее изображение", "Próxima imagem"),
    ("Show source", "ماخذ دکھائیں", "إظهار المصدر", "显示源文本", "स्रोत दिखाएँ", "Mostrar el código fuente", "Afficher la source", "Показать исходный код", "Mostrar o código-fonte"),
    ("Show as a tree", "درخت کی شکل میں دکھائیں", "العرض كشجرة", "以树形显示", "ट्री के रूप में दिखाएँ", "Mostrar como árbol", "Afficher en arbre", "Показать в виде дерева", "Mostrar como árvore"),
    ("Fold everything", "سب سمیٹیں", "طيّ الكل", "全部折叠", "सब समेटें", "Plegar todo", "Tout replier", "Свернуть всё", "Recolher tudo"),
    ("Unfold everything", "سب کھولیں", "توسيع الكل", "全部展开", "सब खोलें", "Desplegar todo", "Tout déplier", "Развернуть всё", "Expandir tudo"),
    ("This file is too big to show as a tree", "یہ فائل درخت کی شکل میں دکھانے کے لیے بہت بڑی ہے", "هذا الملف أكبر من أن يُعرض كشجرة", "此文件太大，无法以树形显示", "यह फ़ाइल ट्री के रूप में दिखाने के लिए बहुत बड़ी है", "Este archivo es demasiado grande para mostrarlo como árbol", "Ce fichier est trop volumineux pour être affiché en arbre", "Этот файл слишком большой, чтобы показать его в виде дерева", "Este arquivo é grande demais para ser mostrado como árvore"),
    (
        "{n} keys",
        {"one": "{n} کلید", "other": "{n} کلیدیں"},
        {"one": "مفتاح واحد", "two": "مفتاحان", "few": "{n} مفاتيح", "many": "{n} مفتاحًا", "other": "{n} مفتاح"},
        "{n} 个键",
        {"one": "{n} कुंजी", "other": "{n} कुंजियाँ"},
        {"one": "{n} clave", "other": "{n} claves"},
        {"one": "{n} clé", "other": "{n} clés"},
        {"one": "{n} ключ", "few": "{n} ключа", "many": "{n} ключей", "other": "{n} ключа"},
        {"one": "{n} chave", "other": "{n} chaves"},
    ),
    (
        "{n} items",
        {"one": "{n} چیز", "other": "{n} چیزیں"},
        {"one": "عنصر واحد", "two": "عنصران", "few": "{n} عناصر", "many": "{n} عنصرًا", "other": "{n} عنصر"},
        "{n} 项",
        {"one": "{n} आइटम", "other": "{n} आइटम"},
        {"one": "{n} elemento", "other": "{n} elementos"},
        {"one": "{n} élément", "other": "{n} éléments"},
        {"one": "{n} элемент", "few": "{n} элемента", "many": "{n} элементов", "other": "{n} элемента"},
        {"one": "{n} item", "other": "{n} itens"},
    ),
    ("Reading font", "پڑھنے کا فونٹ", "خط القراءة", "阅读字体", "पढ़ने का फ़ॉन्ट", "Fuente de lectura", "Police de lecture", "Шрифт для чтения", "Fonte de leitura"),
    ("As written", "جیسا لکھا گیا", "كما كُتب", "保持原样", "जैसा लिखा है", "Como está escrito", "Comme écrit", "Как в оригинале", "Como escrito"),
    ("Serif", "سیرف", "مذيَّل", "衬线", "सेरिफ़", "Con serifa", "Avec empattement", "С засечками", "Com serifa"),
    ("Sans serif", "بغیر سیرف", "غير مذيَّل", "无衬线", "सैन्स सेरिफ़", "Sin serifa", "Sans empattement", "Без засечек", "Sem serifa"),
    # ---- tools ----
    ("Signatures forgotten", "دستخط بھلا دیے گئے", "نُسيت التواقيع", "已删除签名", "हस्ताक्षर भुला दिए गए", "Firmas olvidadas", "Signatures oubliées", "Подписи забыты", "Assinaturas esquecidas"),
    ("Forget kept signatures", "رکھے گئے دستخط بھول جائیں", "انسَ التواقيع المحفوظة", "删除已保存的签名", "रखे गए हस्ताक्षर भूल जाएँ", "Olvidar las firmas guardadas", "Oublier les signatures gardées", "Забыть сохранённые подписи", "Esquecer as assinaturas salvas"),
    (
        "{n} signatures and initials, kept only on this device",
        {"one": "{n} دستخط یا مخففات، صرف اسی آلے پر", "other": "{n} دستخط اور مخففات، صرف اسی آلے پر"},
        {"one": "توقيع واحد أو أحرف أولى، على هذا الجهاز فقط", "two": "توقيعان أو أحرف أولى، على هذا الجهاز فقط", "few": "{n} تواقيع وأحرف أولى، على هذا الجهاز فقط", "many": "{n} توقيعًا وأحرفًا أولى، على هذا الجهاز فقط", "other": "{n} توقيع وأحرف أولى، على هذا الجهاز فقط"},
        "{n} 个签名和缩写，仅保存在此设备上",
        {"one": "{n} हस्ताक्षर या आद्याक्षर, केवल इसी डिवाइस पर", "other": "{n} हस्ताक्षर और आद्याक्षर, केवल इसी डिवाइस पर"},
        {"one": "{n} firma o iniciales, solo en este dispositivo", "other": "{n} firmas e iniciales, solo en este dispositivo"},
        {"one": "{n} signature ou initiales, seulement sur cet appareil", "other": "{n} signatures et initiales, seulement sur cet appareil"},
        {"one": "{n} подпись или инициалы, хранятся только на этом устройстве", "few": "{n} подписи и инициалы, хранятся только на этом устройстве", "many": "{n} подписей и инициалов, хранятся только на этом устройстве", "other": "{n} подписи и инициалов, хранятся только на этом устройстве"},
        {"one": "{n} assinatura ou iniciais, somente neste dispositivo", "other": "{n} assinaturas e iniciais, somente neste dispositivo"},
    ),
    ("Tools", "اوزار", "الأدوات", "工具", "औज़ार", "Herramientas", "Outils", "Инструменты", "Ferramentas"),
    ("Everything happens on this device. The files you pick stay as they are: each tool saves a new one.", "سب کچھ اسی آلے پر ہوتا ہے۔ آپ کی چنی ہوئی فائلیں جوں کی توں رہتی ہیں: ہر اوزار ایک نئی فائل محفوظ کرتا ہے۔", "كل شيء يحدث على هذا الجهاز. تبقى الملفات التي تختارها كما هي: كل أداة تحفظ ملفًا جديدًا.", "一切都在此设备上完成。你选择的文件保持不变：每个工具都会保存一个新文件。", "सब कुछ इसी डिवाइस पर होता है। आपकी चुनी फ़ाइलें जैसी हैं वैसी रहती हैं: हर औज़ार एक नई फ़ाइल सहेजता है।", "Todo ocurre en este dispositivo. Los archivos que eliges quedan como están: cada herramienta guarda uno nuevo.", "Tout se passe sur cet appareil. Les fichiers choisis restent tels quels : chaque outil en enregistre un nouveau.", "Всё происходит на этом устройстве. Выбранные вами файлы остаются как есть: каждый инструмент сохраняет новый.", "Tudo acontece neste dispositivo. Os arquivos que você escolhe permanecem como estão: cada ferramenta salva um novo."),
    ("Fill in a form and sign it", "فارم بھریں اور دستخط کریں", "املأ نموذجًا ووقّعه", "填写表单并签名", "फ़ॉर्म भरें और हस्ताक्षर करें", "Rellena un formulario y fírmalo", "Remplissez un formulaire et signez-le", "Заполните форму и подпишите её", "Preencha um formulário e assine"),
    ("Merge PDFs", "PDF ملائیں", "دمج ملفات PDF", "合并 PDF", "PDF मिलाएँ", "Combinar PDF", "Fusionner des PDF", "Объединить PDF", "Juntar PDFs"),
    ("Put several PDFs together, in the order you choose", "کئی PDF کو آپ کی چنی ترتیب میں ایک ساتھ جوڑیں", "اجمع عدة ملفات PDF بالترتيب الذي تختاره", "按你选择的顺序合并多个 PDF", "कई PDF को आपके चुने क्रम में एक साथ जोड़ें", "Une varios PDF en el orden que elijas", "Assemblez plusieurs PDF dans l'ordre de votre choix", "Соедините несколько PDF в выбранном вами порядке", "Junte vários PDFs na ordem que você escolher"),
    ("Organize pages", "صفحات ترتیب دیں", "تنظيم الصفحات", "整理页面", "पृष्ठ व्यवस्थित करें", "Organizar páginas", "Organiser les pages", "Упорядочить страницы", "Organizar páginas"),
    ("Turn, move or take out pages", "صفحات گھمائیں، ہٹائیں یا نکالیں", "دوّر الصفحات أو انقلها أو احذفها", "旋转、移动或删除页面", "पृष्ठ घुमाएँ, खिसकाएँ या निकालें", "Gira, mueve o quita páginas", "Faites pivoter, déplacez ou retirez des pages", "Поверните, переместите или уберите страницы", "Gire, mova ou remova páginas"),
    ("Split or extract pages", "صفحات الگ کریں یا نکالیں", "تقسيم الصفحات أو استخراجها", "拆分或提取页面", "पृष्ठ अलग करें या निकालें", "Dividir o extraer páginas", "Diviser ou extraire des pages", "Разделить или извлечь страницы", "Dividir ou extrair páginas"),
    ("Some pages as a new PDF, or every page as its own", "کچھ صفحات ایک نئی PDF میں، یا ہر صفحہ الگ", "بعض الصفحات في ملف PDF جديد، أو كل صفحة في ملف مستقل", "将部分页面存为新 PDF，或每页单独成一个 PDF", "कुछ पृष्ठ एक नई PDF में, या हर पृष्ठ अलग", "Algunas páginas como un PDF nuevo, o cada página por separado", "Quelques pages dans un nouveau PDF, ou chaque page à part", "Несколько страниц в новый PDF или каждая страница отдельно", "Algumas páginas como um novo PDF, ou cada página separada"),
    ("Pictures to PDF", "تصاویر سے PDF", "الصور إلى PDF", "图片转 PDF", "चित्रों से PDF", "Imágenes a PDF", "Images en PDF", "Изображения в PDF", "Imagens para PDF"),
    ("Photos or scans as the pages of one PDF", "تصاویر یا اسکین ایک PDF کے صفحات کے طور پر", "صور أو مسح ضوئي كصفحات ملف PDF واحد", "将照片或扫描件作为一个 PDF 的页面", "फ़ोटो या स्कैन एक PDF के पृष्ठों के रूप में", "Fotos o escaneos como páginas de un PDF", "Des photos ou des scans comme pages d'un même PDF", "Фото или сканы как страницы одного PDF", "Fotos ou digitalizações como as páginas de um só PDF"),
    ("PDF to pictures", "PDF سے تصاویر", "PDF إلى صور", "PDF 转图片", "PDF से चित्र", "PDF a imágenes", "PDF en images", "PDF в изображения", "PDF em imagens"),
    ("Each page as a JPEG or PNG picture", "ہر صفحہ ایک JPEG یا PNG تصویر کے طور پر", "كل صفحة كصورة JPEG أو PNG", "每页存为一张 JPEG 或 PNG 图片", "हर पृष्ठ एक JPEG या PNG चित्र के रूप में", "Cada página como imagen JPEG o PNG", "Chaque page en image JPEG ou PNG", "Каждая страница — изображение JPEG или PNG", "Cada página como imagem JPEG ou PNG"),
    ("Page numbers", "صفحہ نمبر", "أرقام الصفحات", "页码", "पृष्ठ संख्या", "Números de página", "Numéros de page", "Номера страниц", "Números de página"),
    ("Number every page", "ہر صفحے پر نمبر لگائیں", "رقّم كل صفحة", "为每页编号", "हर पृष्ठ पर संख्या लगाएँ", "Numera cada página", "Numérotez chaque page", "Пронумеровать каждую страницу", "Numerar cada página"),
    ("Watermark", "واٹر مارک", "علامة مائية", "水印", "वॉटरमार्क", "Marca de agua", "Filigrane", "Водяной знак", "Marca d'água"),
    ("A word such as DRAFT across every page", "ہر صفحے پر DRAFT جیسا کوئی لفظ", "كلمة مثل DRAFT على كل صفحة", "在每页上加 DRAFT 之类的字样", "हर पृष्ठ पर DRAFT जैसा कोई शब्द", "Una palabra como BORRADOR en cada página", "Un mot comme BROUILLON sur chaque page", "Слово вроде DRAFT на каждой странице", "Uma palavra como RASCUNHO em cada página"),
    ("Add a password", "پاس ورڈ لگائیں", "إضافة كلمة مرور", "添加密码", "पासवर्ड लगाएँ", "Añadir una contraseña", "Ajouter un mot de passe", "Добавить пароль", "Adicionar uma senha"),
    ("A copy that asks for a password to open", "ایسی کاپی جو کھلنے کے لیے پاس ورڈ مانگے", "نسخة تطلب كلمة مرور لفتحها", "打开时需要密码的副本", "ऐसी कॉपी जो खुलने के लिए पासवर्ड माँगे", "Una copia que pide contraseña para abrirse", "Une copie qui demande un mot de passe à l'ouverture", "Копия, которая запрашивает пароль при открытии", "Uma cópia que pede senha para abrir"),
    ("Remove a password", "پاس ورڈ ہٹائیں", "إزالة كلمة مرور", "移除密码", "पासवर्ड हटाएँ", "Quitar una contraseña", "Retirer un mot de passe", "Убрать пароль", "Remover uma senha"),
    ("A copy that opens without one, if you know it", "ایسی کاپی جو اس کے بغیر کھلے، اگر آپ اسے جانتے ہوں", "نسخة تُفتح بدونها، إن كنت تعرفها", "如果你知道密码，可保存无需密码即可打开的副本", "ऐसी कॉपी जो इसके बिना खुले, अगर आप इसे जानते हैं", "Una copia que se abre sin ella, si la conoces", "Une copie qui s'ouvre sans, si vous le connaissez", "Копия, которая открывается без пароля, если вы его знаете", "Uma cópia que abre sem senha, se você a souber"),
    ("Add the watermark", "واٹر مارک لگائیں", "إضافة العلامة المائية", "添加水印", "वॉटरमार्क लगाएँ", "Añadir la marca de agua", "Ajouter le filigrane", "Добавить водяной знак", "Adicionar a marca d'água"),
    ("All of them", "سب", "كلها", "全部", "सभी", "Todas", "Toutes", "Все", "Todas"),
    ("Choose a PDF", "کوئی PDF چنیں", "اختر ملف PDF", "选择 PDF", "कोई PDF चुनें", "Elegir un PDF", "Choisir un PDF", "Выбрать PDF", "Escolher um PDF"),
    ("DRAFT", "DRAFT", "DRAFT", "DRAFT", "DRAFT", "BORRADOR", "BROUILLON", "DRAFT", "RASCUNHO"),
    ("Each page is saved as a PDF of its own, together in a ZIP file.", "ہر صفحہ الگ PDF کے طور پر، سب ایک ZIP فائل میں محفوظ ہوتے ہیں۔", "تُحفظ كل صفحة كملف PDF مستقل، وكلها معًا في ملف ZIP.", "每页都保存为单独的 PDF，并打包到一个 ZIP 文件中。", "हर पृष्ठ अलग PDF के रूप में, सब एक ZIP फ़ाइल में सहेजे जाते हैं।", "Cada página se guarda como un PDF propio, todos juntos en un archivo ZIP.", "Chaque page est enregistrée dans son propre PDF, le tout dans un fichier ZIP.", "Каждая страница сохраняется как отдельный PDF, все вместе в ZIP-файле.", "Cada página é salva como um PDF separado, todos juntos em um arquivo ZIP."),
    ("Picture size", "تصویر کا سائز", "حجم الصورة", "图片尺寸", "चित्र का आकार", "Tamaño de la imagen", "Taille de l'image", "Размер фото", "Tamanho da imagem"),
    ("Earlier", "پہلے", "قبل", "前移", "पहले", "Antes", "Avant", "Раньше", "Antes"),
    ("Every page as its own PDF", "ہر صفحہ الگ PDF", "كل صفحة في ملف PDF مستقل", "每页单独成一个 PDF", "हर पृष्ठ अलग PDF", "Cada página como su propio PDF", "Chaque page dans son propre PDF", "Каждая страница как отдельный PDF", "Cada página como um PDF separado"),
    ("Extract", "نکالیں", "استخراج", "提取", "निकालें", "Extraer", "Extraire", "Извлечь", "Extrair"),
    ("For example 1-3, 5", "مثال کے طور پر 1-3, 5", "مثلًا 1-3, 5", "例如 1-3, 5", "उदाहरण के लिए 1-3, 5", "Por ejemplo 1-3, 5", "Par exemple 1-3, 5", "Например, 1-3, 5", "Por exemplo 1-3, 5"),
    ("How", "کیسے", "كيف", "样式", "कैसे", "Cómo", "Comment", "Как", "Como"),
    ("Keep it somewhere safe: without it the copy cannot be opened. Paperwren does not keep it.", "اسے محفوظ جگہ رکھیں: اس کے بغیر کاپی نہیں کھل سکتی۔ Paperwren اسے نہیں رکھتا۔", "احفظها في مكان آمن: لا يمكن فتح النسخة بدونها. لا يحتفظ بها Paperwren.", "请妥善保管：没有它就无法打开副本。Paperwren 不会保存它。", "इसे सुरक्षित जगह रखें: इसके बिना कॉपी नहीं खुल सकती। Paperwren इसे नहीं रखता।", "Guárdala en un lugar seguro: sin ella no se puede abrir la copia. Paperwren no la guarda.", "Gardez-le en lieu sûr : sans lui, la copie ne peut pas être ouverte. Paperwren ne le conserve pas.", "Храните его в надёжном месте: без него копию не открыть. Paperwren его не сохраняет.", "Guarde-a em um lugar seguro: sem ela, a cópia não pode ser aberta. O Paperwren não a guarda."),
    ("Later", "بعد میں", "بعد", "后移", "बाद में", "Después", "Après", "Позже", "Depois"),
    ("Make a PDF", "PDF بنائیں", "إنشاء PDF", "生成 PDF", "PDF बनाएँ", "Crear un PDF", "Créer un PDF", "Создать PDF", "Criar um PDF"),
    ("Make pictures", "تصاویر بنائیں", "إنشاء صور", "生成图片", "चित्र बनाएँ", "Crear imágenes", "Créer des images", "Создать изображения", "Criar imagens"),
    ("Merge", "ملائیں", "دمج", "合并", "मिलाएँ", "Combinar", "Fusionner", "Объединить", "Juntar"),
    ("Merge, split, organize pages, number them, add a password", "ملائیں، الگ کریں، صفحات ترتیب دیں، نمبر لگائیں، پاس ورڈ لگائیں", "دمج، تقسيم، تنظيم الصفحات وترقيمها، إضافة كلمة مرور", "合并、拆分、整理页面、添加页码和密码", "मिलाएँ, अलग करें, पृष्ठ व्यवस्थित करें, संख्या लगाएँ, पासवर्ड लगाएँ", "Combina, divide, organiza y numera páginas, añade una contraseña", "Fusionnez, divisez, organisez et numérotez les pages, ajoutez un mot de passe", "Объединяйте, разделяйте, упорядочивайте и нумеруйте страницы, добавляйте пароль", "Junte, divida, organize e numere páginas, adicione uma senha"),
    ("More PDF tools", "PDF کے مزید اوزار", "مزيد من أدوات PDF", "更多 PDF 工具", "PDF के और औज़ार", "Más herramientas PDF", "Autres outils PDF", "Другие инструменты PDF", "Mais ferramentas de PDF"),
    ("Move down", "نیچے لے جائیں", "نقل للأسفل", "下移", "नीचे ले जाएँ", "Bajar", "Descendre", "Переместить вниз", "Mover para baixo"),
    ("Move up", "اوپر لے جائیں", "نقل للأعلى", "上移", "ऊपर ले जाएँ", "Subir", "Monter", "Переместить вверх", "Mover para cima"),
    ("Number the pages", "صفحات پر نمبر لگائیں", "ترقيم الصفحات", "添加页码", "पृष्ठों पर संख्या लगाएँ", "Numerar las páginas", "Numéroter les pages", "Пронумеровать страницы", "Numerar as páginas"),
    ("Opening…", "کھل رہی ہے…", "جارٍ الفتح…", "正在打开…", "खुल रही है…", "Abriendo…", "Ouverture…", "Открытие…", "Abrindo…"),
    ("Page {n} of {total}", "صفحہ {n} از {total}", "الصفحة {n} من {total}", "第 {n} 页，共 {total} 页", "पृष्ठ {n} / {total}", "Página {n} de {total}", "Page {n} sur {total}", "Страница {n} из {total}", "Página {n} de {total}"),
    ("Pick the PDF and type its password; the copy opens without it.", "PDF چنیں اور اس کا پاس ورڈ لکھیں؛ کاپی اس کے بغیر کھلے گی۔", "اختر ملف PDF واكتب كلمة مروره؛ تُفتح النسخة بدونها.", "选择 PDF 并输入其密码；副本无需密码即可打开。", "PDF चुनें और उसका पासवर्ड लिखें; कॉपी उसके बिना खुलेगी।", "Elige el PDF y escribe su contraseña; la copia se abre sin ella.", "Choisissez le PDF et saisissez son mot de passe ; la copie s'ouvre sans.", "Выберите PDF и введите его пароль; копия открывается без пароля.", "Escolha o PDF e digite a senha dele; a cópia abre sem ela."),
    ("Save a locked copy", "مقفل کاپی محفوظ کریں", "حفظ نسخة مقفلة", "保存加密副本", "लॉक की गई कॉपी सहेजें", "Guardar una copia protegida", "Enregistrer une copie verrouillée", "Сохранить защищённую копию", "Salvar uma cópia protegida"),
    ("Save an unlocked copy", "بغیر قفل کی کاپی محفوظ کریں", "حفظ نسخة غير مقفلة", "保存无密码副本", "बिना लॉक की कॉपी सहेजें", "Guardar una copia sin contraseña", "Enregistrer une copie déverrouillée", "Сохранить копию без пароля", "Salvar uma cópia sem senha"),
    ("Select none", "کوئی نہ چنیں", "إلغاء التحديد", "取消全选", "कोई न चुनें", "No seleccionar ninguna", "Tout désélectionner", "Снять выделение", "Não selecionar nenhuma"),
    ("Split", "الگ کریں", "تقسيم", "拆分", "अलग करें", "Dividir", "Diviser", "Разделить", "Dividir"),
    ("Take out", "نکالیں", "إزالة", "移除", "निकालें", "Quitar", "Retirer", "Убрать", "Retirar"),
    ("Tap pages to select them", "صفحات چننے کے لیے ان پر ٹیپ کریں", "انقر على الصفحات لتحديدها", "点按页面以选择", "पृष्ठ चुनने के लिए उन पर टैप करें", "Toca las páginas para seleccionarlas", "Touchez des pages pour les sélectionner", "Коснитесь страниц, чтобы выбрать их", "Toque nas páginas para selecioná-las"),
    ("The document has {n} pages", "دستاویز میں {n} صفحات ہیں", "يحتوي المستند على {n} صفحة", "该文档共 {n} 页", "दस्तावेज़ में {n} पृष्ठ हैं", "El documento tiene {n} páginas", "Le document compte {n} pages", "В документе страниц: {n}", "O documento tem {n} páginas"),
    ("The pages you name are saved, in that order, as a new PDF.", "آپ کے بتائے ہوئے صفحات اسی ترتیب میں ایک نئی PDF میں محفوظ ہوتے ہیں۔", "تُحفظ الصفحات التي تذكرها، بهذا الترتيب، في ملف PDF جديد.", "你指定的页面将按该顺序保存为新的 PDF。", "आपके बताए पृष्ठ उसी क्रम में एक नई PDF में सहेजे जाते हैं।", "Las páginas que indiques se guardan, en ese orden, como un PDF nuevo.", "Les pages indiquées sont enregistrées, dans cet ordre, dans un nouveau PDF.", "Указанные вами страницы сохраняются в этом порядке как новый PDF.", "As páginas que você indicar são salvas, nessa ordem, como um novo PDF."),
    ("The pictures are saved together in a ZIP file.", "تصاویر ایک ZIP فائل میں ایک ساتھ محفوظ ہوتی ہیں۔", "تُحفظ الصور معًا في ملف ZIP.", "图片将一起保存在一个 ZIP 文件中。", "चित्र एक ZIP फ़ाइल में एक साथ सहेजे जाते हैं।", "Las imágenes se guardan juntas en un archivo ZIP.", "Les images sont enregistrées ensemble dans un fichier ZIP.", "Изображения сохраняются вместе в ZIP-файле.", "As imagens são salvas juntas em um arquivo ZIP."),
    ("The same password again", "وہی پاس ورڈ دوبارہ", "كلمة المرور نفسها مرة أخرى", "再次输入相同的密码", "वही पासवर्ड फिर से", "La misma contraseña otra vez", "Le même mot de passe à nouveau", "Тот же пароль ещё раз", "A mesma senha novamente"),
    ("The two passwords are not the same", "دونوں پاس ورڈ ایک جیسے نہیں ہیں", "كلمتا المرور غير متطابقتين", "两次输入的密码不一致", "दोनों पासवर्ड एक जैसे नहीं हैं", "Las dos contraseñas no coinciden", "Les deux mots de passe ne sont pas identiques", "Пароли не совпадают", "As duas senhas não são iguais"),
    ("This PDF has no password to remove.", "اس PDF پر ہٹانے کے لیے کوئی پاس ورڈ نہیں ہے۔", "لا توجد كلمة مرور لإزالتها من ملف PDF هذا.", "此 PDF 没有可移除的密码。", "इस PDF पर हटाने के लिए कोई पासवर्ड नहीं है।", "Este PDF no tiene contraseña que quitar.", "Ce PDF n'a pas de mot de passe à retirer.", "У этого PDF нет пароля, который можно убрать.", "Este PDF não tem senha para remover."),
    ("Turn left", "بائیں گھمائیں", "تدوير لليسار", "向左旋转", "बाईं ओर घुमाएँ", "Girar a la izquierda", "Pivoter à gauche", "Повернуть влево", "Girar para a esquerda"),
    ("Turn right", "دائیں گھمائیں", "تدوير لليمين", "向右旋转", "दाईं ओर घुमाएँ", "Girar a la derecha", "Pivoter à droite", "Повернуть вправо", "Girar para a direita"),
    ("Use Latin letters: a PDF's standard fonts have no others.", "لاطینی حروف استعمال کریں: PDF کے معیاری فونٹس میں دوسرے حروف نہیں ہوتے۔", "استخدم الحروف اللاتينية: الخطوط القياسية في PDF لا تحتوي غيرها.", "请使用拉丁字母：PDF 的标准字体不含其他文字。", "लैटिन अक्षर इस्तेमाल करें: PDF के मानक फ़ॉन्ट में दूसरे अक्षर नहीं होते।", "Usa letras latinas: las fuentes estándar de un PDF no tienen otras.", "Utilisez des lettres latines : les polices standard d'un PDF n'en ont pas d'autres.", "Используйте латинские буквы: в стандартных шрифтах PDF других нет.", "Use letras latinas: as fontes padrão de um PDF não têm outras."),
    ("Where", "کہاں", "أين", "位置", "कहाँ", "Dónde", "Où", "Где", "Onde"),
    ("Working…", "کام ہو رہا ہے…", "جارٍ العمل…", "处理中…", "काम हो रहा है…", "Trabajando…", "Traitement…", "Обработка…", "Processando…"),
    ("locked", "مقفل", "مقفل", "已加密", "लॉक", "protegido", "verrouillé", "защищено", "protegido"),
    ("merged", "ملا ہوا", "مدمج", "已合并", "मिलाया गया", "combinado", "fusionné", "объединено", "combinado"),
    ("numbered", "نمبر شدہ", "مرقّم", "已编号", "संख्या सहित", "numerado", "numéroté", "пронумеровано", "numerado"),
    ("organized", "ترتیب شدہ", "منظّم", "已整理", "व्यवस्थित", "organizado", "organisé", "упорядочено", "organizado"),
    ("page {n}", "صفحہ {n}", "الصفحة {n}", "第 {n} 页", "पृष्ठ {n}", "página {n}", "page {n}", "страница {n}", "página {n}"),
    ("pages", "صفحات", "صفحات", "页面", "पृष्ठ", "páginas", "pages", "страницы", "páginas"),
    ("pictures", "تصاویر", "صور", "图片", "चित्र", "imágenes", "images", "изображения", "imagens"),
    ("unlocked", "بغیر قفل", "غير مقفل", "已解密", "अनलॉक", "sin contraseña", "déverrouillé", "без пароля", "sem senha"),
    ("watermarked", "واٹر مارک شدہ", "بعلامة مائية", "已加水印", "वॉटरमार्क सहित", "con marca de agua", "filigrané", "с водяным знаком", "com marca d'água"),
    ("{name} couldn't be read", "{name} پڑھی نہیں جا سکی", "تعذّرت قراءة {name}", "无法读取 {name}", "{name} पढ़ी नहीं जा सकी", "No se pudo leer {name}", "Impossible de lire {name}", "Не удалось прочитать {name}", "Não foi possível ler {name}"),
    ("{name} isn't a PDF", "{name} PDF نہیں ہے", "{name} ليس ملف PDF", "{name} 不是 PDF", "{name} PDF नहीं है", "{name} no es un PDF", "{name} n'est pas un PDF", "{name} — не PDF", "{name} não é um PDF"),
    ("{name} isn't a picture", "{name} تصویر نہیں ہے", "{name} ليس صورة", "{name} 不是图片", "{name} चित्र नहीं है", "{name} no es una imagen", "{name} n'est pas une image", "{name} — не изображение", "{name} não é uma imagem"),
    (
        "{n} pages in all",
        {"one": "کل {n} صفحہ", "other": "کل {n} صفحات"},
        {"one": "صفحة واحدة في المجموع", "two": "صفحتان في المجموع", "few": "{n} صفحات في المجموع", "many": "{n} صفحة في المجموع", "other": "{n} صفحة في المجموع"},
        "共 {n} 页",
        {"one": "कुल {n} पृष्ठ", "other": "कुल {n} पृष्ठ"},
        {"one": "{n} página en total", "other": "{n} páginas en total"},
        {"one": "{n} page en tout", "other": "{n} pages en tout"},
        {"one": "Всего {n} страница", "few": "Всего {n} страницы", "many": "Всего {n} страниц", "other": "Всего {n} страницы"},
        {"one": "{n} página no total", "other": "{n} páginas no total"},
    ),
    (
        "{n} pages selected",
        {"one": "{n} صفحہ منتخب", "other": "{n} صفحات منتخب"},
        {"one": "صفحة واحدة محددة", "two": "صفحتان محددتان", "few": "{n} صفحات محددة", "many": "{n} صفحة محددة", "other": "{n} صفحة محددة"},
        "已选择 {n} 页",
        {"one": "{n} पृष्ठ चुना गया", "other": "{n} पृष्ठ चुने गए"},
        {"one": "{n} página seleccionada", "other": "{n} páginas seleccionadas"},
        {"one": "{n} page sélectionnée", "other": "{n} pages sélectionnées"},
        {"one": "Выбрана {n} страница", "few": "Выбрано {n} страницы", "many": "Выбрано {n} страниц", "other": "Выбрано {n} страницы"},
        {"one": "{n} página selecionada", "other": "{n} páginas selecionadas"},
    ),
    # ---- tools: fill & sign ----
    ("A new PDF is made; the file you opened stays as it was.", "ایک نئی PDF بنتی ہے؛ کھولی گئی فائل جوں کی توں رہتی ہے۔", "يُنشأ ملف PDF جديد، ويبقى الملف الذي فتحته كما هو.", "将生成一个新的 PDF；你打开的文件保持不变。", "एक नई PDF बनती है; खोली गई फ़ाइल जैसी थी वैसी रहती है।", "Se crea un PDF nuevo; el archivo que abriste queda como estaba.", "Un nouveau PDF est créé ; le fichier ouvert reste tel quel.", "Создаётся новый PDF; открытый вами файл остаётся без изменений.", "Um novo PDF é criado; o arquivo que você abriu permanece como estava."),
    ("Add to the page", "صفحے پر لگائیں", "إضافة إلى الصفحة", "添加到页面", "पृष्ठ पर जोड़ें", "Añadir a la página", "Ajouter à la page", "Добавить на страницу", "Adicionar à página"),
    ("Black ink", "کالی سیاہی", "حبر أسود", "黑色墨水", "काली स्याही", "Tinta negra", "Encre noire", "Чёрные чернила", "Tinta preta"),
    ("Blue ink", "نیلی سیاہی", "حبر أزرق", "蓝色墨水", "नीली स्याही", "Tinta azul", "Encre bleue", "Синие чернила", "Tinta azul"),
    ("Clear", "صاف کریں", "مسح", "清除", "साफ़ करें", "Borrar", "Effacer", "Очистить", "Limpar"),
    ("Couldn't save a copy", "کاپی محفوظ نہیں ہو سکی", "تعذّر حفظ نسخة", "无法保存副本", "कॉपी सहेजी नहीं जा सकी", "No se pudo guardar una copia", "Impossible d'enregistrer une copie", "Не удалось сохранить копию", "Não foi possível salvar uma cópia"),
    ("Cross", "کراس", "علامة خطأ", "叉号", "क्रॉस", "Aspa", "Croix", "Крестик", "Cruz"),
    ("Date", "تاریخ", "التاريخ", "日期", "तारीख", "Fecha", "Date", "Дата", "Data"),
    ("Discard", "ضائع کریں", "تجاهل", "放弃", "छोड़ दें", "Descartar", "Abandonner", "Отбросить", "Descartar"),
    ("Draw", "بنائیں", "ارسم", "手写", "बनाएँ", "Dibujar", "Dessiner", "Рисовать", "Desenhar"),
    ("Fill & sign", "پُر کریں اور دستخط کریں", "التعبئة والتوقيع", "填写并签名", "भरें और हस्ताक्षर करें", "Rellenar y firmar", "Remplir et signer", "Заполнить и подписать", "Preencher e assinar"),
    ("Fill in its form, sign it, add text or a date", "اس کا فارم بھریں، دستخط کریں، متن یا تاریخ لگائیں", "املأ نموذجه، ووقّعه، وأضف نصًا أو تاريخًا", "填写表单、签名、添加文字或日期", "इसका फ़ॉर्म भरें, हस्ताक्षर करें, टेक्स्ट या तारीख जोड़ें", "Rellena su formulario, fírmalo, añade texto o una fecha", "Remplissez son formulaire, signez-le, ajoutez du texte ou une date", "Заполните форму, подпишите, добавьте текст или дату", "Preencha o formulário, assine, adicione texto ou uma data"),
    ("Forget this signature", "یہ دستخط بھول جائیں", "انسَ هذا التوقيع", "删除此签名", "यह हस्ताक्षर भूल जाएँ", "Olvidar esta firma", "Oublier cette signature", "Забыть эту подпись", "Esquecer esta assinatura"),
    ("Initials", "مخففات", "الأحرف الأولى", "姓名缩写", "आद्याक्षर", "Iniciales", "Initiales", "Инициалы", "Iniciais"),
    ("Its author doesn't allow changes", "اس کا مصنف تبدیلیوں کی اجازت نہیں دیتا", "لا يسمح مؤلفه بإجراء تغييرات", "作者不允许更改", "इसके लेखक बदलाव की अनुमति नहीं देते", "Su autor no permite cambios", "Son auteur n'autorise pas les modifications", "Автор не разрешает вносить изменения", "O autor não permite alterações"),
    ("Keep editing", "ترمیم جاری رکھیں", "متابعة التعديل", "继续编辑", "बदलाव जारी रखें", "Seguir editando", "Continuer à modifier", "Продолжить редактирование", "Continuar editando"),
    ("Keep it on this device for next time", "اگلی بار کے لیے اسے اس آلے پر رکھیں", "احتفظ به على هذا الجهاز للمرة القادمة", "保存在此设备上以便下次使用", "अगली बार के लिए इसे इस डिवाइस पर रखें", "Guardarla en este dispositivo para la próxima vez", "La garder sur cet appareil pour la prochaine fois", "Оставить на этом устройстве на следующий раз", "Manter neste dispositivo para a próxima vez"),
    ("Leave without saving?", "محفوظ کیے بغیر چھوڑیں؟", "المغادرة دون حفظ؟", "不保存就离开？", "सहेजे बिना छोड़ें?", "¿Salir sin guardar?", "Quitter sans enregistrer ?", "Выйти без сохранения?", "Sair sem salvar?"),
    ("Make the form's answers part of the page, so they can't be changed", "فارم کے جوابات کو صفحے کا حصہ بنا دیں تاکہ وہ بدلے نہ جا سکیں", "اجعل إجابات النموذج جزءًا من الصفحة كي لا يمكن تغييرها", "将表单答案并入页面，使其无法更改", "फ़ॉर्म के जवाब पृष्ठ का हिस्सा बना दें ताकि वे बदले न जा सकें", "Integrar las respuestas en la página para que no puedan cambiarse", "Intégrer les réponses à la page pour qu'elles ne puissent plus être modifiées", "Сделать ответы формы частью страницы, чтобы их нельзя было изменить", "Tornar as respostas do formulário parte da página, para que não possam ser alteradas"),
    ("New initials", "نئے مخففات", "أحرف أولى جديدة", "新的缩写", "नए आद्याक्षर", "Iniciales nuevas", "Nouvelles initiales", "Новые инициалы", "Novas iniciais"),
    ("New signature", "نیا دستخط", "توقيع جديد", "新签名", "नया हस्ताक्षर", "Firma nueva", "Nouvelle signature", "Новая подпись", "Nova assinatura"),
    ("Pick a picture", "کوئی تصویر چنیں", "اختر صورة", "选择图片", "कोई चित्र चुनें", "Elegir una imagen", "Choisir une image", "Выбрать изображение", "Escolher uma imagem"),
    ("Upload", "اپ لوڈ", "رفع", "上传", "अपलोड", "Subir", "Importer", "Загрузить", "Importar"),
    ("Pick a PNG of your signature, or a photo of it signed on white paper. Paper is made clear.", "اپنے دستخط کی PNG چنیں، یا سفید کاغذ پر کیے گئے دستخط کی تصویر۔ کاغذ شفاف کر دیا جاتا ہے۔", "اختر صورة PNG لتوقيعك، أو صورة له موقّعًا على ورق أبيض. تُجعل الورقة شفافة.", "选择签名的 PNG 图片，或在白纸上签名后拍的照片。纸张部分会变为透明。", "अपने हस्ताक्षर की PNG चुनें, या सफ़ेद कागज़ पर किए हस्ताक्षर की फ़ोटो। कागज़ पारदर्शी कर दिया जाता है।", "Elige un PNG de tu firma o una foto de ella hecha en papel blanco. El papel se vuelve transparente.", "Choisissez un PNG de votre signature, ou une photo de celle-ci sur papier blanc. Le papier devient transparent.", "Выберите PNG с вашей подписью или фото подписи на белой бумаге. Бумага станет прозрачной.", "Escolha um PNG da sua assinatura ou uma foto dela feita em papel branco. O papel fica transparente."),
    ("No signature was found in that picture", "اس تصویر میں کوئی دستخط نہیں ملا", "لم يُعثر على توقيع في هذه الصورة", "在这张图片中没有找到签名", "इस चित्र में कोई हस्ताक्षर नहीं मिला", "No se encontró ninguna firma en esa imagen", "Aucune signature trouvée dans cette image", "На этом изображении подпись не найдена", "Nenhuma assinatura foi encontrada nessa imagem"),
    ("Your stamp", "آپ کی مہر", "ختمك", "你的图章", "आपकी मुहर", "Tu sello", "Votre tampon", "Ваш штамп", "Seu carimbo"),
    ("New stamp", "نئی مہر", "ختم جديد", "新图章", "नई मुहर", "Nuevo sello", "Nouveau tampon", "Новый штамп", "Novo carimbo"),
    ("Forget this stamp", "یہ مہر بھول جائیں", "انسَ هذا الختم", "删除此图章", "यह मुहर भूल जाएँ", "Olvidar este sello", "Oublier ce tampon", "Забыть этот штамп", "Esquecer este carimbo"),
    ("Forget kept stamps", "رکھی گئی مہریں بھول جائیں", "انسَ الأختام المحفوظة", "删除已保存的图章", "रखी गई मुहरें भूल जाएँ", "Olvidar los sellos guardados", "Oublier les tampons gardés", "Забыть сохранённые штампы", "Esquecer os carimbos mantidos"),
    ("Stamps forgotten", "مہریں بھلا دی گئیں", "نُسيت الأختام", "已删除图章", "मुहरें भुला दी गईं", "Sellos olvidados", "Tampons oubliés", "Штампы забыты", "Carimbos esquecidos"),
    ("Kept only on this device", "صرف اسی آلے پر رکھی گئی", "محفوظة على هذا الجهاز فقط", "仅保存在此设备上", "केवल इसी डिवाइस पर रखी गई", "Guardado solo en este dispositivo", "Gardé uniquement sur cet appareil", "Хранится только на этом устройстве", "Mantido somente neste dispositivo"),
    ("Make", "بنائیں", "إنشاء", "制作", "बनाएँ", "Crear", "Créer", "Создать", "Criar"),
    ("Stamp text", "مہر کی تحریر", "نص الختم", "图章文字", "मुहर का पाठ", "Texto del sello", "Texte du tampon", "Текст штампа", "Texto do carimbo"),
    ("Type the stamp's words, or pick one below.", "مہر کے الفاظ لکھیں، یا نیچے سے کوئی چنیں۔", "اكتب كلمات الختم، أو اختر واحدًا أدناه.", "输入图章文字，或从下面选择一个。", "मुहर के शब्द लिखें, या नीचे से कोई चुनें।", "Escribe las palabras del sello o elige una abajo.", "Tapez les mots du tampon, ou choisissez-en un ci-dessous.", "Введите текст штампа или выберите один из вариантов ниже.", "Digite as palavras do carimbo ou escolha uma abaixo."),
    ("Pick a PNG of your stamp, or a photo of it on white paper.", "اپنی مہر کی PNG چنیں، یا سفید کاغذ پر اس کی تصویر۔", "اختر صورة PNG لختمك، أو صورة له على ورق أبيض.", "选择图章的 PNG 图片，或盖在白纸上的照片。", "अपनी मुहर की PNG चुनें, या सफ़ेद कागज़ पर उसकी फ़ोटो।", "Elige un PNG de tu sello o una foto de él en papel blanco.", "Choisissez un PNG de votre tampon, ou une photo de celui-ci sur papier blanc.", "Выберите PNG со штампом или его фото на белой бумаге.", "Escolha um PNG do seu carimbo ou uma foto dele em papel branco."),
    ("APPROVED", "منظور شدہ", "معتمد", "已批准", "स्वीकृत", "APROBADO", "APPROUVÉ", "УТВЕРЖДЕНО", "APROVADO"),
    ("PAID", "ادا شدہ", "مدفوع", "已付款", "भुगतान हो गया", "PAGADO", "PAYÉ", "ОПЛАЧЕНО", "PAGO"),
    ("RECEIVED", "موصول ہوا", "تم الاستلام", "已收到", "प्राप्त हुआ", "RECIBIDO", "REÇU", "ПОЛУЧЕНО", "RECEBIDO"),
    ("CONFIDENTIAL", "خفیہ", "سري", "机密", "गोपनीय", "CONFIDENCIAL", "CONFIDENTIEL", "КОНФИДЕНЦИАЛЬНО", "CONFIDENCIAL"),
    ("Red ink", "سرخ سیاہی", "حبر أحمر", "红色墨水", "लाल स्याही", "Tinta roja", "Encre rouge", "Красные чернила", "Tinta vermelha"),
    ("Green ink", "سبز سیاہی", "حبر أخضر", "绿色墨水", "हरी स्याही", "Tinta verde", "Encre verte", "Зелёные чернила", "Tinta verde"),
    ("Box", "چوکور", "مربع", "方形", "चौकोर", "Rectangular", "Carré", "Прямоугольный", "Retangular"),
    ("Round", "گول", "دائري", "圆形", "गोल", "Redondo", "Rond", "Круглый", "Redondo"),
    ("Add today's date", "آج کی تاریخ شامل کریں", "أضف تاريخ اليوم", "加上今天的日期", "आज की तारीख़ जोड़ें", "Añadir la fecha de hoy", "Ajouter la date du jour", "Добавить сегодняшнюю дату", "Adicionar a data de hoje"),
    ("Make the white background clear", "سفید پس منظر شفاف کریں", "اجعل الخلفية البيضاء شفافة", "将白色背景变为透明", "सफ़ेद पृष्ठभूमि पारदर्शी करें", "Hacer transparente el fondo blanco", "Rendre le fond blanc transparent", "Сделать белый фон прозрачным", "Tornar o fundo branco transparente"),
    ("No stamp was found in that picture", "اس تصویر میں کوئی مہر نہیں ملی", "لم يُعثر على ختم في هذه الصورة", "在这张图片中没有找到图章", "इस चित्र में कोई मुहर नहीं मिली", "No se encontró ningún sello en esa imagen", "Aucun tampon trouvé dans cette image", "На этом изображении штамп не найден", "Nenhum carimbo foi encontrado nessa imagem"),
    ("Pick another", "کوئی اور چنیں", "اختر غيرها", "另选一张", "कोई दूसरी चुनें", "Elegir otra", "En choisir une autre", "Выбрать другое", "Escolher outra"),
    ("Save", "محفوظ کریں", "حفظ", "保存", "सहेजें", "Guardar", "Enregistrer", "Сохранить", "Salvar"),
    ("Saved as {name}", "{name} کے نام سے محفوظ ہو گئی", "حُفظ باسم {name}", "已另存为 {name}", "{name} के नाम से सहेजी गई", "Guardado como {name}", "Enregistré sous {name}", "Сохранено как {name}", "Salvo como {name}"),
    ("Saving…", "محفوظ ہو رہی ہے…", "جارٍ الحفظ…", "正在保存…", "सहेजी जा रही है…", "Guardando…", "Enregistrement…", "Сохранение…", "Salvando…"),
    ("Sign here", "یہاں دستخط کریں", "وقّع هنا", "在此签名", "यहाँ हस्ताक्षर करें", "Firma aquí", "Signez ici", "Подпишите здесь", "Assine aqui"),
    ("Signature", "دستخط", "التوقيع", "签名", "हस्ताक्षर", "Firma", "Signature", "Подпись", "Assinatura"),
    ("That picture couldn't be read", "یہ تصویر پڑھی نہیں جا سکی", "تعذّرت قراءة تلك الصورة", "无法读取该图片", "वह चित्र पढ़ा नहीं जा सका", "No se pudo leer esa imagen", "Impossible de lire cette image", "Не удалось прочитать это изображение", "Não foi possível ler essa imagem"),
    ("This PDF's password is needed to save a copy", "کاپی محفوظ کرنے کے لیے اس PDF کا پاس ورڈ درکار ہے", "يلزم كلمة مرور ملف PDF هذا لحفظ نسخة", "需要此 PDF 的密码才能保存副本", "कॉपी सहेजने के लिए इस PDF का पासवर्ड चाहिए", "Se necesita la contraseña de este PDF para guardar una copia", "Le mot de passe de ce PDF est nécessaire pour enregistrer une copie", "Чтобы сохранить копию, нужен пароль от этого PDF", "A senha deste PDF é necessária para salvar uma cópia"),
    ("Tick", "ٹک", "علامة صح", "勾号", "सही का निशान", "Marca", "Coche", "Галочка", "Visto"),
    ("Type here", "یہاں لکھیں", "اكتب هنا", "在此输入", "यहाँ लिखें", "Escribe aquí", "Écrivez ici", "Введите здесь", "Digite aqui"),
    ("Type into the form's fields", "فارم کے خانوں میں لکھیں", "اكتب في حقول النموذج", "在表单字段中输入", "फ़ॉर्म के खानों में लिखें", "Escribe en los campos del formulario", "Écrivez dans les champs du formulaire", "Вводите текст в поля формы", "Digite nos campos do formulário"),
    ("Type into the form's fields, or add to the page from the tools", "فارم کے خانوں میں لکھیں، یا اوزاروں سے صفحے پر کچھ لگائیں", "اكتب في حقول النموذج، أو أضف إلى الصفحة من الأدوات", "在表单字段中输入，或用工具在页面上添加内容", "फ़ॉर्म के खानों में लिखें, या औज़ारों से पृष्ठ पर कुछ जोड़ें", "Escribe en los campos del formulario o añade a la página con las herramientas", "Écrivez dans les champs du formulaire ou ajoutez à la page avec les outils", "Вводите текст в поля формы или добавляйте на страницу с помощью инструментов", "Digite nos campos do formulário ou adicione à página com as ferramentas"),
    ("Use it", "استعمال کریں", "استخدمه", "使用", "इस्तेमाल करें", "Usar", "Utiliser", "Использовать", "Usar"),
    ("What you added is lost unless you save a copy.", "جب تک آپ کاپی محفوظ نہ کریں، جو کچھ آپ نے لگایا وہ ضائع ہو جائے گا۔", "سيضيع ما أضفته ما لم تحفظ نسخة.", "除非保存副本，否则你添加的内容将丢失。", "जब तक आप कॉपी नहीं सहेजते, जो कुछ आपने जोड़ा वह खो जाएगा।", "Lo que añadiste se perderá si no guardas una copia.", "Ce que vous avez ajouté sera perdu si vous n'enregistrez pas de copie.", "Добавленное будет потеряно, если вы не сохраните копию.", "O que você adicionou será perdido se você não salvar uma cópia."),
    ("Your initials", "آپ کے مخففات", "أحرفك الأولى", "你的姓名缩写", "आपके आद्याक्षर", "Tus iniciales", "Vos initiales", "Ваши инициалы", "Suas iniciais"),
    ("Your name", "آپ کا نام", "اسمك", "你的名字", "आपका नाम", "Tu nombre", "Votre nom", "Ваше имя", "Seu nome"),
    ("Your signature", "آپ کے دستخط", "توقيعك", "你的签名", "आपके हस्ताक्षर", "Tu firma", "Votre signature", "Ваша подпись", "Sua assinatura"),
    ("filled in", "پُر شدہ", "مُعبّأ", "已填写", "भरा हुआ", "rellenado", "rempli", "заполнено", "preenchido"),
    ("signed", "دستخط شدہ", "موقَّع", "已签名", "हस्ताक्षरित", "firmado", "signé", "подписано", "assinado"),
    ("Rename", "نام بدلیں", "إعادة التسمية", "重命名", "नाम बदलें", "Cambiar nombre", "Renommer", "Переименовать", "Renomear"),
    ("New name", "نیا نام", "الاسم الجديد", "新名称", "नया नाम", "Nombre nuevo", "Nouveau nom", "Новое имя", "Novo nome"),
    ("Renamed to {name}", "نام بدل کر {name} کر دیا", "أُعيدت التسمية إلى {name}", "已重命名为 {name}", "नाम बदलकर {name} किया गया", "Ahora se llama {name}", "Renommé en {name}", "Переименовано в {name}", "Renomeado para {name}"),
    ("Type a name", "کوئی نام لکھیں", "اكتب اسمًا", "请输入名称", "कोई नाम लिखें", "Escribe un nombre", "Saisissez un nom", "Введите имя", "Digite um nome"),
    ("A name can't contain any of \\ / : * ? \" < > |", "نام میں ان میں سے کوئی حرف نہیں ہو سکتا: \\ / : * ? \" < > |", "لا يمكن أن يحتوي الاسم على أيٍّ من \\ / : * ? \" < > |", "名称不能包含以下任何字符：\\ / : * ? \" < > |", "नाम में इनमें से कोई अक्षर नहीं हो सकता: \\ / : * ? \" < > |", "Un nombre no puede contener ninguno de \\ / : * ? \" < > |", "Un nom ne peut contenir aucun de ces caractères : \\ / : * ? \" < > |", "Имя не может содержать ни один из символов: \\ / : * ? \" < > |", "Um nome não pode conter nenhum destes: \\ / : * ? \" < > |"),
    ("That name is kept by the system", "یہ نام سسٹم کے لیے مخصوص ہے", "هذا الاسم محجوز للنظام", "该名称为系统保留", "यह नाम सिस्टम के लिए आरक्षित है", "Ese nombre está reservado por el sistema", "Ce nom est réservé par le système", "Это имя зарезервировано системой", "Esse nome é reservado pelo sistema"),
    ("That name is too long", "یہ نام بہت لمبا ہے", "هذا الاسم طويل جدًا", "名称太长", "यह नाम बहुत लंबा है", "Ese nombre es demasiado largo", "Ce nom est trop long", "Слишком длинное имя", "Esse nome é longo demais"),
    ("That name can't be used", "یہ نام استعمال نہیں ہو سکتا", "لا يمكن استخدام هذا الاسم", "无法使用该名称", "यह नाम इस्तेमाल नहीं हो सकता", "No se puede usar ese nombre", "Ce nom ne peut pas être utilisé", "Это имя использовать нельзя", "Esse nome não pode ser usado"),
    ("Another file in that folder already has this name", "اس فولڈر میں کسی اور فائل کا یہی نام ہے", "يوجد ملف آخر في ذلك المجلد بهذا الاسم", "该文件夹中已有同名文件", "उस फ़ोल्डर में किसी दूसरी फ़ाइल का यही नाम है", "Otro archivo de esa carpeta ya tiene este nombre", "Un autre fichier de ce dossier porte déjà ce nom", "Другой файл в этой папке уже называется так", "Outro arquivo dessa pasta já tem esse nome"),
    ("The file is no longer where it was", "فائل اب وہاں نہیں ہے جہاں تھی", "لم يعد الملف في مكانه", "文件已不在原位置", "फ़ाइल अब वहाँ नहीं है जहाँ थी", "El archivo ya no está donde estaba", "Le fichier n'est plus à son emplacement", "Файла больше нет на прежнем месте", "O arquivo não está mais onde estava"),
    ("Couldn't rename this file", "اس فائل کا نام نہیں بدلا جا سکا", "تعذّرت إعادة تسمية هذا الملف", "无法重命名此文件", "इस फ़ाइल का नाम नहीं बदला जा सका", "No se pudo cambiar el nombre de este archivo", "Impossible de renommer ce fichier", "Не удалось переименовать этот файл", "Não foi possível renomear este arquivo"),
    ("This file was changed by another app", "یہ فائل کسی اور ایپ نے بدل دی ہے", "غيّر تطبيق آخر هذا الملف", "此文件已被其他应用更改", "इस फ़ाइल को किसी दूसरे ऐप ने बदल दिया है", "Otra app ha cambiado este archivo", "Une autre app a modifié ce fichier", "Этот файл изменило другое приложение", "Este arquivo foi alterado por outro app"),
    ("Reload", "دوبارہ لوڈ کریں", "إعادة التحميل", "重新载入", "फिर से लोड करें", "Volver a cargar", "Recharger", "Перезагрузить", "Recarregar"),
    ("Keep showing this version", "یہی ورژن دکھاتے رہیں", "الاستمرار في عرض هذه النسخة", "继续显示此版本", "यही संस्करण दिखाते रहें", "Seguir mostrando esta versión", "Garder cette version", "Оставить эту версию", "Continuar mostrando esta versão"),
    ("Presenter view, in a slide show", "سلائیڈ شو میں پیش کار کا منظر", "عرض المقدِّم، أثناء عرض الشرائح", "幻灯片放映时的演示者视图", "स्लाइड शो में प्रस्तुतकर्ता दृश्य", "Vista del moderador, en una presentación", "Mode présentateur, pendant un diaporama", "Режим докладчика в показе слайдов", "Modo apresentador, em uma apresentação de slides"),
    ("Laser pointer, in a slide show", "سلائیڈ شو میں لیزر پوائنٹر", "مؤشر الليزر، أثناء عرض الشرائح", "幻灯片放映时的激光笔", "स्लाइड शो में लेज़र पॉइंटर", "Puntero láser, en una presentación", "Pointeur laser, pendant un diaporama", "Лазерная указка в показе слайдов", "Ponteiro laser, em uma apresentação de slides"),
    ("Presenter view", "پیش کار کا منظر", "عرض المقدِّم", "演示者视图", "प्रस्तुतकर्ता दृश्य", "Vista del moderador", "Mode présentateur", "Режим докладчика", "Modo apresentador"),
    ("Laser pointer", "لیزر پوائنٹر", "مؤشر الليزر", "激光笔", "लेज़र पॉइंटर", "Puntero láser", "Pointeur laser", "Лазерная указка", "Ponteiro laser"),
    ("Start the timer", "ٹائمر شروع کریں", "تشغيل المؤقّت", "开始计时", "टाइमर शुरू करें", "Iniciar el temporizador", "Démarrer le chronomètre", "Запустить таймер", "Iniciar o cronômetro"),
    ("Pause the timer", "ٹائمر روکیں", "إيقاف المؤقّت مؤقتًا", "暂停计时", "टाइमर रोकें", "Pausar el temporizador", "Mettre le chronomètre en pause", "Приостановить таймер", "Pausar o cronômetro"),
    ("Reset the timer", "ٹائمر دوبارہ صفر کریں", "إعادة ضبط المؤقّت", "重置计时", "टाइमर रीसेट करें", "Reiniciar el temporizador", "Remettre le chronomètre à zéro", "Сбросить таймер", "Zerar o cronômetro"),
    ("Next: slide {n}", "اگلی: سلائیڈ {n}", "التالية: الشريحة {n}", "下一张：第 {n} 张幻灯片", "अगली: स्लाइड {n}", "Siguiente: diapositiva {n}", "Suivante : diapositive {n}", "Далее: слайд {n}", "Próximo: slide {n}"),
    ("End of the show", "پیشکش کا اختتام", "نهاية العرض", "放映结束", "प्रस्तुति का अंत", "Fin de la presentación", "Fin du diaporama", "Конец показа", "Fim da apresentação"),
    ("Wrap lines", "سطریں لپیٹیں", "التفاف الأسطر", "自动换行", "पंक्तियाँ रैप करें", "Ajustar líneas", "Retour à la ligne", "Переносить строки", "Quebrar linhas"),
    ("Line numbers", "سطر نمبر", "أرقام الأسطر", "行号", "पंक्ति संख्याएँ", "Números de línea", "Numéros de ligne", "Номера строк", "Números de linha"),
    ("This file has too many lines to number", "اس فائل میں نمبر لگانے کے لیے بہت زیادہ سطریں ہیں", "في هذا الملف أسطر أكثر من أن تُرقَّم", "此文件行数过多，无法编号", "इस फ़ाइल में संख्या देने के लिए बहुत अधिक पंक्तियाँ हैं", "Este archivo tiene demasiadas líneas para numerarlas", "Ce fichier a trop de lignes pour les numéroter", "В этом файле слишком много строк для нумерации", "Este arquivo tem linhas demais para numerar"),
    # ---- PDF: details, view, find, print ----
    ("Title", "عنوان", "العنوان", "标题", "शीर्षक", "Título", "Titre", "Название", "Título"),
    ("Author", "مصنف", "المؤلف", "作者", "लेखक", "Autor", "Auteur", "Автор", "Autor"),
    ("Created", "تخلیق کی تاریخ", "تاريخ الإنشاء", "创建时间", "बनाने की तिथि", "Creado", "Créé", "Создан", "Criado"),
    ("Subject", "موضوع", "الموضوع", "主题", "विषय", "Asunto", "Sujet", "Тема", "Assunto"),
    ("Last changed", "آخری تبدیلی", "آخر تعديل", "上次修改", "अंतिम बदलाव", "Último cambio", "Dernière modification", "Последнее изменение", "Última alteração"),
    ("Last changed by", "آخری تبدیلی کرنے والا", "آخر تعديل بواسطة", "上次修改者", "अंतिम बदलाव करने वाले", "Último cambio por", "Dernière modification par", "Последним изменил", "Última alteração por"),
    ("Words", "الفاظ", "الكلمات", "字数", "शब्द", "Palabras", "Mots", "Слова", "Palavras"),
    ("Made with", "جس سے بنائی گئی", "أُنشئ بواسطة", "创建工具", "इससे बनाया गया", "Creado con", "Créé avec", "Создан в", "Feito com"),
    ("Two pages side by side", "دو صفحات ساتھ ساتھ", "صفحتان جنبًا إلى جنب", "双页并排", "दो पृष्ठ साथ-साथ", "Dos páginas en paralelo", "Deux pages côte à côte", "Две страницы рядом", "Duas páginas lado a lado"),
    ("Match case", "بڑے چھوٹے حروف کا فرق", "مطابقة حالة الأحرف", "区分大小写", "बड़े-छोटे अक्षर मिलाएँ", "Coincidir mayúsculas y minúsculas", "Respecter la casse", "Учитывать регистр", "Diferenciar maiúsculas e minúsculas"),
    ("Whole words", "مکمل الفاظ", "كلمات كاملة", "全字匹配", "पूरे शब्द", "Palabras completas", "Mots entiers", "Слова целиком", "Palavras inteiras"),
    ("This page", "یہ صفحہ", "هذه الصفحة", "当前页", "यह पृष्ठ", "Esta página", "Cette page", "Эта страница", "Esta página"),
    ("All {n} pages", "تمام صفحات ({n})", "كل الصفحات ({n})", "全部 {n} 页", "सभी पृष्ठ ({n})", "Todas las páginas ({n})", "Toutes les pages ({n})", "Все страницы ({n})", "Todas as {n} páginas"),
    ("First page to print", "پرنٹ کرنے کا پہلا صفحہ", "أول صفحة للطباعة", "要打印的第一页", "प्रिंट करने का पहला पृष्ठ", "Primera página que imprimir", "Première page à imprimer", "Первая страница для печати", "Primeira página a imprimir"),
    ("Last page to print", "پرنٹ کرنے کا آخری صفحہ", "آخر صفحة للطباعة", "要打印的最后一页", "प्रिंट करने का अंतिम पृष्ठ", "Última página que imprimir", "Dernière page à imprimer", "Последняя страница для печати", "Última página a imprimir"),
    ("to", "تا", "إلى", "至", "से", "a", "à", "по", "a"),
    ("Print these", "یہ پرنٹ کریں", "طباعة هذه", "打印这些页", "इन्हें प्रिंट करें", "Imprimir estas", "Imprimer celles-ci", "Печатать эти", "Imprimir estas"),
    # ---- reading: page colour ----
    ("Page colour", "صفحے کا رنگ", "لون الصفحة", "页面颜色", "पृष्ठ का रंग", "Color de página", "Couleur de la page", "Цвет страницы", "Cor da página"),
    ("Original", "اصل", "الأصلي", "原始", "मूल", "Original", "D'origine", "Оригинал", "Original"),
    ("Sepia", "سیپیا", "سيبيا", "棕褐色", "सीपिया", "Sepia", "Sépia", "Сепия", "Sépia"),
    ("Dark", "گہرا", "داكن", "深色", "गहरा", "Oscuro", "Sombre", "Тёмный", "Escuro"),
    ("Light", "ہلکا", "فاتح", "浅色", "हल्का", "Claro", "Clair", "Светлый", "Claro"),
    ("Write your note here", "اپنا نوٹ یہاں لکھیں", "اكتب ملاحظتك هنا", "在此写下笔记", "अपना नोट यहाँ लिखें", "Escribe tu nota aquí", "Écrivez votre note ici", "Напишите заметку здесь", "Escreva sua nota aqui"),
    ("Match the theme", "تھیم کے مطابق", "حسب السمة", "跟随主题", "थीम के अनुसार", "Según el tema", "Selon le thème", "Как в теме", "Seguir o tema"),
    # ---- PDF: pages in a row, a book's cover, links followed ----
    ("Scroll pages sideways", "صفحات کو افقی طور پر سکرول کریں", "تمرير الصفحات أفقيًا", "横向滚动页面", "पृष्ठों को बगल में स्क्रॉल करें", "Desplazar las páginas en horizontal", "Faire défiler les pages horizontalement", "Прокручивать страницы по горизонтали", "Rolar as páginas na horizontal"),
    ("First page on its own", "پہلا صفحہ الگ", "الصفحة الأولى بمفردها", "首页单独显示", "पहला पृष्ठ अलग", "Primera página sola", "Première page seule", "Первая страница отдельно", "Primeira página sozinha"),
    ("Back to page {n}", "صفحہ {n} پر واپس", "العودة إلى الصفحة {n}", "返回第 {n} 页", "पृष्ठ {n} पर वापस", "Volver a la página {n}", "Revenir à la page {n}", "Назад к странице {n}", "Voltar à página {n}"),
    ("Sideways", "افقی", "أفقيًا", "横向", "बगल में", "En horizontal", "Horizontal", "По горизонтали", "Na horizontal"),
    # ---- PDF: comments, attachments, layers, details ----
    ("Comments", "تبصرے", "التعليقات", "批注", "टिप्पणियाँ", "Comentarios", "Commentaires", "Комментарии", "Comentários"),
    ("Attachments", "منسلکات", "المرفقات", "附件", "अनुलग्नक", "Archivos adjuntos", "Pièces jointes", "Вложения", "Anexos"),
    ("Layers", "پرتیں", "الطبقات", "图层", "परतें", "Capas", "Calques", "Слои", "Camadas"),
    ("Untitled layer", "بے نام پرت", "طبقة بلا اسم", "未命名图层", "बिना नाम की परत", "Capa sin nombre", "Calque sans nom", "Слой без названия", "Camada sem nome"),
    ("Note", "نوٹ", "ملاحظة", "注释", "नोट", "Nota", "Note", "Заметка", "Nota"),
    ("Text box", "ٹیکسٹ باکس", "مربع نص", "文本框", "टेक्स्ट बॉक्स", "Cuadro de texto", "Zone de texte", "Текстовое поле", "Caixa de texto"),
    ("Highlight", "نمایاں", "تمييز", "高亮", "हाइलाइट", "Resaltado", "Surlignage", "Выделение", "Destaque"),
    ("Underline", "خط کشیدہ", "تسطير", "下划线", "रेखांकन", "Subrayado", "Soulignement", "Подчёркивание", "Sublinhado"),
    ("Strikethrough", "کاٹا ہوا", "يتوسطه خط", "删除线", "काटा गया", "Tachado", "Barré", "Зачёркивание", "Tachado"),
    ("Drawing", "خاکہ کشی", "رسم", "绘图", "चित्रांकन", "Dibujo", "Dessin", "Рисунок", "Desenho"),
    ("Shape", "شکل", "شكل", "形状", "आकृति", "Forma", "Forme", "Фигура", "Forma"),
    ("Stamp", "مہر", "ختم", "图章", "मुहर", "Sello", "Tampon", "Штамп", "Carimbo"),
    ("Insertion", "اضافہ", "إدراج", "插入", "सम्मिलन", "Inserción", "Insertion", "Вставка", "Inserção"),
    ("Looking for comments", "تبصرے تلاش ہو رہے ہیں", "جارٍ البحث عن التعليقات", "正在查找批注", "टिप्पणियाँ खोजी जा रही हैं", "Buscando comentarios", "Recherche des commentaires", "Поиск комментариев", "Procurando comentários"),
    ("This PDF has no comments", "اس PDF میں کوئی تبصرہ نہیں", "لا يحتوي ملف PDF هذا على تعليقات", "此 PDF 没有批注", "इस PDF में कोई टिप्पणी नहीं है", "Este PDF no tiene comentarios", "Ce PDF n'a pas de commentaires", "В этом PDF нет комментариев", "Este PDF não tem comentários"),
    ("Page size", "صفحے کا سائز", "حجم الصفحة", "页面尺寸", "पृष्ठ का आकार", "Tamaño de página", "Format de page", "Размер страницы", "Tamanho da página"),
    ("PDF version", "PDF ورژن", "إصدار PDF", "PDF 版本", "PDF संस्करण", "Versión de PDF", "Version PDF", "Версия PDF", "Versão do PDF"),
    ("Copying", "نقل", "النسخ", "复制", "कॉपी करना", "Copia", "Copie", "Копирование", "Cópia"),
    ("The author asks that its text not be copied", "مصنف نے درخواست کی ہے کہ اس کا متن نقل نہ کیا جائے", "يطلب المؤلف عدم نسخ نصه", "作者要求不要复制其文字", "लेखक ने अनुरोध किया है कि इसका टेक्स्ट कॉपी न किया जाए", "El autor pide que no se copie su texto", "L'auteur demande que son texte ne soit pas copié", "Автор просит не копировать текст", "O autor pede que o texto não seja copiado"),
    ("This PDF restricts copying", "یہ PDF نقل کرنے پر پابندی لگاتی ہے", "يقيّد ملف PDF هذا النسخ", "此 PDF 限制复制", "यह PDF कॉपी करने पर रोक लगाती है", "Este PDF restringe la copia", "Ce PDF restreint la copie", "Этот PDF ограничивает копирование", "Este PDF restringe a cópia"),
    ("Inside another document", "کسی دوسری دستاویز کے اندر", "داخل مستند آخر", "在另一个文档中", "किसी दूसरे दस्तावेज़ के अंदर", "Dentro de otro documento", "Dans un autre document", "Внутри другого документа", "Dentro de outro documento"),
    ("Crop margins", "حاشیے کاٹیں", "قص الهوامش", "裁剪页边距", "हाशिये काटें", "Recortar márgenes", "Rogner les marges", "Обрезать поля", "Cortar margens"),
    # ---- bookmarks ----
    ("Add bookmark", "بُک مارک شامل کریں", "إضافة إشارة مرجعية", "添加书签", "बुकमार्क जोड़ें", "Añadir marcador", "Ajouter un signet", "Добавить закладку", "Adicionar marcador"),
    ("Bookmarks", "بُک مارکس", "الإشارات المرجعية", "书签", "बुकमार्क", "Marcadores", "Signets", "Закладки", "Marcadores"),
    ("Remove bookmark", "بُک مارک ہٹائیں", "إزالة الإشارة المرجعية", "移除书签", "बुकमार्क हटाएँ", "Quitar marcador", "Retirer le signet", "Удалить закладку", "Remover marcador"),
    ("Bookmark added", "بُک مارک شامل ہو گیا", "أُضيفت الإشارة المرجعية", "已添加书签", "बुकमार्क जोड़ा गया", "Marcador añadido", "Signet ajouté", "Закладка добавлена", "Marcador adicionado"),
    ("No bookmarks yet. Add one from the menu, or with Ctrl+D.", "ابھی کوئی بُک مارک نہیں۔ مینو سے یا Ctrl+D سے شامل کریں۔", "لا توجد إشارات مرجعية بعد. أضف واحدة من القائمة أو باستخدام Ctrl+D.", "还没有书签。可从菜单或按 Ctrl+D 添加。", "अभी कोई बुकमार्क नहीं। मेनू से या Ctrl+D से जोड़ें।", "Aún no hay marcadores. Añade uno desde el menú o con Ctrl+D.", "Aucun signet pour l'instant. Ajoutez-en un depuis le menu ou avec Ctrl+D.", "Закладок пока нет. Добавьте её через меню или нажмите Ctrl+D.", "Ainda não há marcadores. Adicione um pelo menu ou com Ctrl+D."),
    ("No bookmarks yet. Add one from the menu.", "ابھی کوئی بُک مارک نہیں۔ مینو سے شامل کریں۔", "لا توجد إشارات مرجعية بعد. أضف واحدة من القائمة.", "还没有书签。可从菜单添加。", "अभी कोई बुकमार्क नहीं। मेनू से जोड़ें।", "Aún no hay marcadores. Añade uno desde el menú.", "Aucun signet pour l'instant. Ajoutez-en un depuis le menu.", "Закладок пока нет. Добавьте её через меню.", "Ainda não há marcadores. Adicione um pelo menu."),
    ("{n}% through", "{n}% مکمل", "{n}% من المستند", "已读 {n}%", "{n}% पूरा", "Al {n}%", "À {n} %", "Пройдено {n}%", "Em {n}%"),
    ("Bookmark this place", "اس جگہ کو بُک مارک کریں", "إضافة هذا الموضع إلى الإشارات المرجعية", "为此处添加书签", "इस जगह को बुकमार्क करें", "Marcar este lugar", "Marquer cet endroit", "Поставить закладку здесь", "Marcar este local"),
    ("Bookmarks deleted", "بُک مارکس حذف ہو گئے", "حُذفت الإشارات المرجعية", "书签已删除", "बुकमार्क हटा दिए गए", "Marcadores eliminados", "Signets supprimés", "Закладки удалены", "Marcadores excluídos"),
    ("Delete bookmarks", "بُک مارکس حذف کریں", "حذف الإشارات المرجعية", "删除书签", "बुकमार्क हटाएँ", "Eliminar marcadores", "Supprimer les signets", "Удалить закладки", "Excluir marcadores"),
    (
        "{n} bookmarks, kept only on this device",
        {"one": "{n} بُک مارک، صرف اس آلے پر محفوظ", "other": "{n} بُک مارکس، صرف اس آلے پر محفوظ"},
        {"zero": "لا إشارات مرجعية، تُحفظ على هذا الجهاز فقط", "one": "إشارة مرجعية واحدة، محفوظة على هذا الجهاز فقط", "two": "إشارتان مرجعيتان، محفوظتان على هذا الجهاز فقط", "few": "{n} إشارات مرجعية، محفوظة على هذا الجهاز فقط", "many": "{n} إشارة مرجعية، محفوظة على هذا الجهاز فقط", "other": "{n} إشارة مرجعية، محفوظة على هذا الجهاز فقط"},
        "{n} 个书签，仅保存在此设备上",
        {"one": "{n} बुकमार्क, केवल इस डिवाइस पर", "other": "{n} बुकमार्क, केवल इस डिवाइस पर"},
        {"one": "{n} marcador, guardado solo en este dispositivo", "other": "{n} marcadores, guardados solo en este dispositivo"},
        {"one": "{n} signet, conservé uniquement sur cet appareil", "other": "{n} signets, conservés uniquement sur cet appareil"},
        {"one": "{n} закладка, хранится только на этом устройстве", "few": "{n} закладки, хранятся только на этом устройстве", "many": "{n} закладок, хранятся только на этом устройстве", "other": "{n} закладки, хранятся только на этом устройстве"},
        {"one": "{n} marcador, mantido somente neste dispositivo", "other": "{n} marcadores, mantidos somente neste dispositivo"},
    ),
    # ---- books (EPUB) ----
    ("This book has no contents list", "اس کتاب میں فہرستِ مضامین نہیں", "لا يحتوي هذا الكتاب على فهرس", "这本书没有目录", "इस किताब में विषय-सूची नहीं है", "Este libro no tiene índice", "Ce livre n'a pas de table des matières", "В этой книге нет оглавления", "Este livro não tem sumário"),
    ("Publisher", "ناشر", "الناشر", "出版者", "प्रकाशक", "Editorial", "Éditeur", "Издатель", "Editora"),
    ("Chapters", "ابواب", "الفصول", "章节", "अध्याय", "Capítulos", "Chapitres", "Главы", "Capítulos"),
    ("Opening book", "کتاب کھل رہی ہے", "جارٍ فتح الكتاب", "正在打开书籍", "किताब खुल रही है", "Abriendo el libro", "Ouverture du livre", "Открытие книги", "Abrindo o livro"),
    ("This book is locked", "یہ کتاب مقفل ہے", "هذا الكتاب مقفل", "这本书已加密", "यह किताब लॉक है", "Este libro está bloqueado", "Ce livre est verrouillé", "Эта книга защищена", "Este livro está bloqueado"),
    ("Can't open this book", "یہ کتاب نہیں کھل سکتی", "تعذّر فتح هذا الكتاب", "无法打开这本书", "यह किताब नहीं खुल सकती", "No se puede abrir este libro", "Impossible d'ouvrir ce livre", "Не удаётся открыть эту книгу", "Não é possível abrir este livro"),
    ("It is protected by its store (DRM) and can only be read in that store's app.", "یہ اپنے اسٹور کی طرف سے محفوظ (DRM) ہے اور صرف اسی اسٹور کی ایپ میں پڑھی جا سکتی ہے۔", "إنه محمي من متجره (DRM) ولا يمكن قراءته إلا في تطبيق ذلك المتجر.", "它受其商店保护（DRM），只能在该商店的应用中阅读。", "यह अपने स्टोर द्वारा सुरक्षित (DRM) है और केवल उसी स्टोर के ऐप में पढ़ी जा सकती है।", "Está protegido por su tienda (DRM) y solo se puede leer en la aplicación de esa tienda.", "Il est protégé par sa boutique (DRM) et ne peut être lu que dans l'application de cette boutique.", "Она защищена магазином (DRM) и читается только в приложении этого магазина.", "Ele é protegido pela loja (DRM) e só pode ser lido no app dessa loja."),
    ("The file is damaged or isn't a valid EPUB book.", "فائل خراب ہے یا درست EPUB کتاب نہیں۔", "الملف تالف أو ليس كتاب EPUB صالحًا.", "文件已损坏或不是有效的 EPUB 书籍。", "फ़ाइल खराब है या मान्य EPUB किताब नहीं है।", "El archivo está dañado o no es un libro EPUB válido.", "Le fichier est endommagé ou n'est pas un livre EPUB valide.", "Файл повреждён или не является корректной книгой EPUB.", "O arquivo está danificado ou não é um livro EPUB válido."),
    # ---- read aloud ----
    ("Read aloud", "بلند آواز سے پڑھیں", "القراءة بصوت عالٍ", "朗读", "ज़ोर से पढ़ें", "Leer en voz alta", "Lire à voix haute", "Читать вслух", "Ler em voz alta"),
    ("Previous sentence", "پچھلا جملہ", "الجملة السابقة", "上一句", "पिछला वाक्य", "Frase anterior", "Phrase précédente", "Предыдущее предложение", "Frase anterior"),
    ("Next sentence", "اگلا جملہ", "الجملة التالية", "下一句", "अगला वाक्य", "Frase siguiente", "Phrase suivante", "Следующее предложение", "Próxima frase"),
    ("Pause", "روکیں", "إيقاف مؤقت", "暂停", "रोकें", "Pausa", "Pause", "Пауза", "Pausar"),
    ("Resume", "جاری رکھیں", "استئناف", "继续", "जारी रखें", "Reanudar", "Reprendre", "Продолжить", "Retomar"),
    ("Reading speed {n}×", "پڑھنے کی رفتار {n}×", "سرعة القراءة {n}×", "朗读速度 {n}×", "पढ़ने की गति {n}×", "Velocidad de lectura {n}×", "Vitesse de lecture {n}×", "Скорость чтения {n}×", "Velocidade de leitura {n}×"),
    ("Reading speed", "پڑھنے کی رفتار", "سرعة القراءة", "朗读速度", "पढ़ने की गति", "Velocidad de lectura", "Vitesse de lecture", "Скорость чтения", "Velocidade de leitura"),
    ("Stop reading", "پڑھنا بند کریں", "إيقاف القراءة", "停止朗读", "पढ़ना बंद करें", "Dejar de leer", "Arrêter la lecture", "Остановить чтение", "Parar a leitura"),
    ("Couldn't read this aloud", "اسے بلند آواز سے نہیں پڑھا جا سکا", "تعذّرت قراءة هذا بصوت عالٍ", "无法朗读此内容", "इसे ज़ोर से नहीं पढ़ा जा सका", "No se pudo leer esto en voz alta", "Impossible de lire ceci à voix haute", "Не удалось прочитать это вслух", "Não foi possível ler isto em voz alta"),
    # ---- reading on a phone ----
    ("Scroll by itself", "خود بخود سکرول", "تمرير تلقائي", "自动滚动", "अपने-आप स्क्रॉल", "Desplazamiento automático", "Défilement automatique", "Автопрокрутка", "Rolagem automática"),
    ("Slower", "آہستہ", "أبطأ", "更慢", "धीमा", "Más lento", "Plus lent", "Медленнее", "Mais devagar"),
    ("Faster", "تیز", "أسرع", "更快", "तेज़", "Más rápido", "Plus vite", "Быстрее", "Mais rápido"),
    ("Stop scrolling", "سکرولنگ روکیں", "إيقاف التمرير", "停止滚动", "स्क्रॉल रोकें", "Detener el desplazamiento", "Arrêter le défilement", "Остановить прокрутку", "Parar a rolagem"),
    ("Dim the screen", "اسکرین مدھم کریں", "تعتيم الشاشة", "调暗屏幕", "स्क्रीन धीमी करें", "Atenuar la pantalla", "Assombrir l'écran", "Затемнить экран", "Escurecer a tela"),
    ("{n}% darker", "{n}% گہرا", "أغمق بنسبة {n}%", "调暗 {n}%", "{n}% गहरा", "{n} % más oscuro", "{n} % plus sombre", "Темнее на {n}%", "{n}% mais escuro"),
    ("Turn pages with the volume keys", "والیوم بٹنوں سے صفحے پلٹیں", "قلب الصفحات بأزرار الصوت", "用音量键翻页", "वॉल्यूम बटन से पृष्ठ पलटें", "Pasar páginas con los botones de volumen", "Tourner les pages avec les touches de volume", "Листать страницы кнопками громкости", "Virar páginas com as teclas de volume"),
    ("Down for the next page, up for the one before", "نیچے والا اگلے صفحے کے لیے، اوپر والا پچھلے کے لیے", "خفض الصوت للصفحة التالية، ورفعه للسابقة", "音量减翻到下一页，音量加翻回上一页", "नीचे वाला अगले पृष्ठ के लिए, ऊपर वाला पिछले के लिए", "Bajar para la siguiente página, subir para la anterior", "Bas pour la page suivante, haut pour la précédente", "Вниз — следующая страница, вверх — предыдущая", "Para baixo, a próxima página; para cima, a anterior"),
    ("Tap the sides to turn pages", "صفحے پلٹنے کے لیے کناروں پر تھپتھپائیں", "انقر على الجانبين لقلب الصفحات", "点按两侧翻页", "पृष्ठ पलटने के लिए किनारों पर टैप करें", "Tocar los lados para pasar páginas", "Toucher les bords pour tourner les pages", "Листать страницы касанием по краям", "Tocar nas laterais para virar páginas"),
    ("The left edge goes back, the right edge on", "بایاں کنارہ پیچھے، دایاں آگے", "الحافة اليسرى للرجوع واليمنى للتقدم", "左边缘后退，右边缘前进", "बायाँ किनारा पीछे, दायाँ आगे", "El borde izquierdo retrocede, el derecho avanza", "Le bord gauche recule, le bord droit avance", "Левый край — назад, правый — вперёд", "A borda esquerda volta, a direita avança"),
    # ---- pictures ----
    ("Mirror left to right", "بائیں سے دائیں الٹیں", "قلب من اليسار إلى اليمين", "左右翻转", "बाएँ से दाएँ पलटें", "Reflejar de izquierda a derecha", "Retourner de gauche à droite", "Отразить слева направо", "Espelhar da esquerda para a direita"),
    ("Mirror top to bottom", "اوپر سے نیچے الٹیں", "قلب من الأعلى إلى الأسفل", "上下翻转", "ऊपर से नीचे पलटें", "Reflejar de arriba abajo", "Retourner de haut en bas", "Отразить сверху вниз", "Espelhar de cima para baixo"),
    ("Size in pixels", "پکسل میں سائز", "الحجم بالبكسل", "像素尺寸", "पिक्सेल में आकार", "Tamaño en píxeles", "Taille en pixels", "Размер в пикселях", "Tamanho em pixels"),
    ("Camera", "کیمرا", "الكاميرا", "相机", "कैमरा", "Cámara", "Appareil photo", "Камера", "Câmera"),
    ("Lens", "لینز", "العدسة", "镜头", "लेंस", "Objetivo", "Objectif", "Объектив", "Lente"),
    ("Taken", "کھینچی گئی", "التُقطت", "拍摄时间", "ली गई", "Tomada", "Prise le", "Снято", "Tirada em"),
    ("Exposure", "ایکسپوژر", "التعريض", "曝光", "एक्सपोज़र", "Exposición", "Exposition", "Экспозиция", "Exposição"),
    ("Place", "جگہ", "المكان", "地点", "स्थान", "Lugar", "Lieu", "Место", "Local"),
    ("This device can't draw HEIC pictures. Open it in another app from the menu.", "یہ آلہ HEIC تصاویر نہیں دکھا سکتا۔ مینو سے اسے کسی دوسری ایپ میں کھولیں۔", "لا يستطيع هذا الجهاز عرض صور HEIC. افتحها في تطبيق آخر من القائمة.", "此设备无法显示 HEIC 图片。请从菜单中用其他应用打开。", "यह डिवाइस HEIC चित्र नहीं दिखा सकता। मेनू से इसे किसी दूसरे ऐप में खोलें।", "Este dispositivo no puede mostrar imágenes HEIC. Ábrela en otra aplicación desde el menú.", "Cet appareil ne peut pas afficher les images HEIC. Ouvrez-la dans une autre application depuis le menu.", "Это устройство не может показать изображения HEIC. Откройте файл в другом приложении через меню.", "Este dispositivo não consegue mostrar imagens HEIC. Abra-a em outro app pelo menu."),
    (
        "{n} pictures",
        {"one": "{n} تصویر", "other": "{n} تصاویر"},
        {"zero": "لا صور", "one": "صورة واحدة", "two": "صورتان", "few": "{n} صور", "many": "{n} صورة", "other": "{n} صورة"},
        "{n} 张图片",
        {"one": "{n} चित्र", "other": "{n} चित्र"},
        {"one": "{n} imagen", "other": "{n} imágenes"},
        {"one": "{n} image", "other": "{n} images"},
        {"one": "{n} изображение", "few": "{n} изображения", "many": "{n} изображений", "other": "{n} изображения"},
        {"one": "{n} imagem", "other": "{n} imagens"},
    ),
    # ---- file sizes ----
    ("{n} B", "{n} بائٹ", "{n} بايت", "{n} B", "{n} B", "{n} B", "{n} o", "{n} Б", "{n} B"),
    ("{n} KB", "{n} KB", "{n} ك.ب", "{n} KB", "{n} KB", "{n} KB", "{n} Ko", "{n} КБ", "{n} KB"),
    ("{n} MB", "{n} MB", "{n} م.ب", "{n} MB", "{n} MB", "{n} MB", "{n} Mo", "{n} МБ", "{n} MB"),
    ("{n} GB", "{n} GB", "{n} ج.ب", "{n} GB", "{n} GB", "{n} GB", "{n} Go", "{n} ГБ", "{n} GB"),
    # ---- folders inside a browsed folder ----
    ("Folder path", "فولڈر کا راستہ", "مسار المجلد", "文件夹路径", "फ़ोल्डर का पथ", "Ruta de la carpeta", "Chemin du dossier", "Путь к папке", "Caminho da pasta"),
    ("Show all files", "تمام فائلیں دکھائیں", "عرض كل الملفات", "显示所有文件", "सभी फ़ाइलें दिखाएँ", "Mostrar todos los archivos", "Afficher tous les fichiers", "Показать все файлы", "Mostrar todos os arquivos"),
    ("Show folders", "فولڈر دکھائیں", "عرض المجلدات", "显示文件夹", "फ़ोल्डर दिखाएँ", "Mostrar carpetas", "Afficher les dossiers", "Показать папки", "Mostrar pastas"),
    ("{n} documents", {"one": "{n} دستاویز", "other": "{n} دستاویزات"}, {"one": "مستند واحد", "two": "مستندان", "few": "{n} مستندات", "many": "{n} مستندًا", "other": "{n} مستند"}, "{n} 个文档", {"one": "{n} दस्तावेज़", "other": "{n} दस्तावेज़"}, {"one": "{n} documento", "other": "{n} documentos"}, {"one": "{n} document", "other": "{n} documents"}, {"one": "{n} документ", "few": "{n} документа", "many": "{n} документов", "other": "{n} документа"}, {"one": "{n} documento", "other": "{n} documentos"}),
    # ---- pages turned sideways ----
    ("A tree scrolls down", "درخت نیچے کی طرف سکرول ہوتا ہے", "الشجرة تُمرَّر إلى الأسفل", "树状视图只能向下滚动", "ट्री नीचे की ओर स्क्रॉल होता है", "Un árbol se desplaza hacia abajo", "Une arborescence défile vers le bas", "Дерево прокручивается вниз", "Uma árvore rola para baixo"),
    ("Show the whole file first", "پہلے پوری فائل دکھائیں", "اعرض الملف كاملًا أولًا", "请先显示整个文件", "पहले पूरी फ़ाइल दिखाएँ", "Muestra primero el archivo completo", "Affichez d’abord tout le fichier", "Сначала покажите весь файл", "Mostre o arquivo inteiro primeiro"),
    ("Turn on Reading view first", "پہلے ریڈنگ ویو آن کریں", "شغّل عرض القراءة أولًا", "请先打开阅读视图", "पहले रीडिंग व्यू चालू करें", "Activa primero la vista de lectura", "Activez d’abord le mode lecture", "Сначала включите режим чтения", "Ative primeiro o modo de leitura"),
    # ---- pictures of pages ----
    ("Save page as picture", "صفحہ تصویر کے طور پر محفوظ کریں", "حفظ الصفحة كصورة", "将页面保存为图片", "पृष्ठ को चित्र के रूप में सहेजें", "Guardar página como imagen", "Enregistrer la page en image", "Сохранить страницу как изображение", "Salvar página como imagem"),
    ("Save this picture", "یہ تصویر محفوظ کریں", "حفظ هذه الصورة", "保存这张图片", "यह चित्र सहेजें", "Guardar esta imagen", "Enregistrer cette image", "Сохранить это изображение", "Salvar esta imagem"),
    ("Page {n}, as a picture of its own", "صفحہ {n}، الگ تصویر کے طور پر", "الصفحة {n} كصورة مستقلة", "第 {n} 页，单独保存为图片", "पृष्ठ {n}, अलग चित्र के रूप में", "La página {n}, como imagen aparte", "La page {n}, en image à part", "Страница {n} отдельным изображением", "A página {n}, como uma imagem à parte"),
    ("Couldn't save the picture", "تصویر محفوظ نہیں ہو سکی", "تعذّر حفظ الصورة", "无法保存图片", "चित्र सहेजा नहीं जा सका", "No se pudo guardar la imagen", "Impossible d’enregistrer l’image", "Не удалось сохранить изображение", "Não foi possível salvar a imagem"),
    # ---- tabs ----
    ("Open documents", "کھلی دستاویزات", "المستندات المفتوحة", "打开的文档", "खुले दस्तावेज़", "Documentos abiertos", "Documents ouverts", "Открытые документы", "Documentos abertos"),
    ("Close {name}", "{name} بند کریں", "إغلاق {name}", "关闭 {name}", "{name} बंद करें", "Cerrar {name}", "Fermer {name}", "Закрыть {name}", "Fechar {name}"),
    ("Open another file", "دوسری فائل کھولیں", "فتح ملف آخر", "打开其他文件", "दूसरी फ़ाइल खोलें", "Abrir otro archivo", "Ouvrir un autre fichier", "Открыть другой файл", "Abrir outro arquivo"),
    ("The next and the previous tab", "اگلا اور پچھلا ٹیب", "علامة التبويب التالية والسابقة", "下一个和上一个标签页", "अगला और पिछला टैब", "La pestaña siguiente y la anterior", "L'onglet suivant et le précédent", "Следующая и предыдущая вкладка", "A guia seguinte e a anterior"),
    # ---- updates (Windows and macOS) ----
    ("Updates", "اپ ڈیٹس", "التحديثات", "更新", "अपडेट", "Actualizaciones", "Mises à jour", "Обновления", "Atualizações"),
    ("Check for updates automatically?", "اپ ڈیٹس خود بخود چیک کریں؟", "التحقق من التحديثات تلقائيًا؟", "自动检查更新？", "अपडेट अपने आप जाँचें?", "¿Buscar actualizaciones automáticamente?", "Rechercher les mises à jour automatiquement ?", "Проверять обновления автоматически?", "Verificar atualizações automaticamente?"),
    ("When it starts, Paperwren can ask GitHub whether a new version is out. Nothing about you or your files is sent. You can change this in Settings.", "شروع ہوتے وقت Paperwren گٹ ہب سے پوچھ سکتی ہے کہ کیا نیا ورژن آیا ہے۔ آپ یا آپ کی فائلوں کے بارے میں کچھ نہیں بھیجا جاتا۔ آپ اسے ترتیبات میں بدل سکتے ہیں۔", "عند بدء التشغيل، يمكن لـ Paperwren أن يسأل GitHub عن صدور إصدار جديد. لا يُرسل أي شيء عنك أو عن ملفاتك. يمكنك تغيير ذلك من الإعدادات.", "启动时，Paperwren 可以向 GitHub 查询是否有新版本。不会发送任何关于你或你的文件的信息。你可以在设置中更改此项。", "शुरू होते समय Paperwren GitHub से पूछ सकता है कि नया संस्करण आया है या नहीं। आपके या आपकी फ़ाइलों के बारे में कुछ नहीं भेजा जाता। आप इसे सेटिंग में बदल सकते हैं।", "Al iniciarse, Paperwren puede preguntar a GitHub si hay una versión nueva. No se envía nada sobre ti ni sobre tus archivos. Puedes cambiarlo en Ajustes.", "Au démarrage, Paperwren peut demander à GitHub si une nouvelle version est sortie. Rien ne concernant vous ou vos fichiers n'est envoyé. Vous pouvez changer cela dans Réglages.", "При запуске Paperwren может спросить у GitHub, вышла ли новая версия. Ничего о вас или ваших файлах не отправляется. Это можно изменить в настройках.", "Ao iniciar, o Paperwren pode perguntar ao GitHub se há uma versão nova. Nada sobre você ou seus arquivos é enviado. Você pode mudar isso em Configurações."),
    ("No thanks", "نہیں، شکریہ", "لا، شكرًا", "不用了", "नहीं, धन्यवाद", "No, gracias", "Non merci", "Нет, спасибо", "Não, obrigado"),
    ("Check automatically", "خود بخود چیک کریں", "تحقق تلقائيًا", "自动检查", "अपने आप जाँचें", "Buscar automáticamente", "Rechercher automatiquement", "Проверять автоматически", "Verificar automaticamente"),
    ("Paperwren {version} is available", "Paperwren {version} دستیاب ہے", "Paperwren {version} متاح", "Paperwren {version} 已发布", "Paperwren {version} उपलब्ध है", "Paperwren {version} está disponible", "Paperwren {version} est disponible", "Доступна версия Paperwren {version}", "Paperwren {version} está disponível"),
    ("Install and restart", "انسٹال کر کے دوبارہ شروع کریں", "التثبيت وإعادة التشغيل", "安装并重新启动", "इंस्टॉल करें और फिर से शुरू करें", "Instalar y reiniciar", "Installer et redémarrer", "Установить и перезапустить", "Instalar e reiniciar"),
    ("Downloading the update", "اپ ڈیٹ ڈاؤن لوڈ ہو رہی ہے", "جارٍ تنزيل التحديث", "正在下载更新", "अपडेट डाउनलोड हो रहा है", "Descargando la actualización", "Téléchargement de la mise à jour", "Загрузка обновления", "Baixando a atualização"),
    ("Downloading the update: {percent}%", "اپ ڈیٹ ڈاؤن لوڈ ہو رہی ہے: {percent}%", "جارٍ تنزيل التحديث: {percent}%", "正在下载更新：{percent}%", "अपडेट डाउनलोड हो रहा है: {percent}%", "Descargando la actualización: {percent} %", "Téléchargement de la mise à jour : {percent} %", "Загрузка обновления: {percent}%", "Baixando a atualização: {percent}%"),
    ("A new version of Paperwren is ready to install.", "Paperwren کا نیا ورژن انسٹال کرنے کے لیے تیار ہے۔", "إصدار جديد من Paperwren جاهز للتثبيت.", "Paperwren 新版本已可安装。", "Paperwren का नया संस्करण इंस्टॉल करने के लिए तैयार है।", "Hay una versión nueva de Paperwren lista para instalar.", "Une nouvelle version de Paperwren est prête à être installée.", "Новая версия Paperwren готова к установке.", "Uma nova versão do Paperwren está pronta para instalar."),
    ("Couldn't install the update", "اپ ڈیٹ انسٹال نہیں ہو سکی", "تعذّر تثبيت التحديث", "无法安装更新", "अपडेट इंस्टॉल नहीं हो सका", "No se pudo instalar la actualización", "Impossible d'installer la mise à jour", "Не удалось установить обновление", "Não foi possível instalar a atualização"),
    ("Check for updates automatically", "اپ ڈیٹس خود بخود چیک کریں", "التحقق من التحديثات تلقائيًا", "自动检查更新", "अपडेट अपने आप जाँचें", "Buscar actualizaciones automáticamente", "Rechercher les mises à jour automatiquement", "Проверять обновления автоматически", "Verificar atualizações automaticamente"),
    ("When it starts, Paperwren asks GitHub for a new version.", "شروع ہوتے وقت Paperwren گٹ ہب سے نیا ورژن پوچھتی ہے۔", "عند بدء التشغيل، يسأل Paperwren موقع GitHub عن إصدار جديد.", "启动时，Paperwren 会向 GitHub 查询新版本。", "शुरू होते समय Paperwren GitHub से नया संस्करण पूछता है।", "Al iniciarse, Paperwren pregunta a GitHub si hay una versión nueva.", "Au démarrage, Paperwren demande à GitHub s'il existe une nouvelle version.", "При запуске Paperwren спрашивает у GitHub о новой версии.", "Ao iniciar, o Paperwren pergunta ao GitHub se há uma versão nova."),
    ("Check for updates", "اپ ڈیٹس چیک کریں", "التحقق من التحديثات", "检查更新", "अपडेट जाँचें", "Buscar actualizaciones", "Rechercher des mises à jour", "Проверить обновления", "Verificar atualizações"),
    ("Checking for updates", "اپ ڈیٹس چیک ہو رہی ہیں", "جارٍ التحقق من التحديثات", "正在检查更新", "अपडेट जाँचे जा रहे हैं", "Buscando actualizaciones", "Recherche de mises à jour", "Проверка обновлений", "Verificando atualizações"),
    ("You have the latest version", "آپ کے پاس تازہ ترین ورژن ہے", "لديك أحدث إصدار", "已是最新版本", "आपके पास नवीनतम संस्करण है", "Tienes la versión más reciente", "Vous avez la dernière version", "У вас последняя версия", "Você tem a versão mais recente"),
    ("Couldn't check for updates", "اپ ڈیٹس چیک نہیں ہو سکیں", "تعذّر التحقق من التحديثات", "无法检查更新", "अपडेट जाँचे नहीं जा सके", "No se pudieron buscar actualizaciones", "Impossible de rechercher des mises à jour", "Не удалось проверить обновления", "Não foi possível verificar atualizações"),
    ("Paperwren goes online only to check for updates, and only if you allow it. It has no ads, no accounts and no analytics, and it asks for no permissions.", "Paperwren صرف اپ ڈیٹس چیک کرنے کے لیے انٹرنیٹ سے جڑتی ہے، اور وہ بھی صرف آپ کی اجازت سے۔ اس میں نہ اشتہارات ہیں، نہ اکاؤنٹس، نہ تجزیات، اور یہ کوئی اجازت نہیں مانگتی۔", "لا يتصل Paperwren بالإنترنت إلا للتحقق من التحديثات، وبإذنك فقط. لا إعلانات ولا حسابات ولا تحليلات، ولا يطلب أي أذونات.", "Paperwren 仅在你允许时联网检查更新。没有广告、没有账户、没有分析，也不请求任何权限。", "Paperwren सिर्फ़ अपडेट जाँचने के लिए ऑनलाइन जाता है, और वह भी आपकी अनुमति से। इसमें न विज्ञापन हैं, न खाते, न एनालिटिक्स, और यह कोई अनुमति नहीं माँगता।", "Paperwren solo se conecta para buscar actualizaciones, y solo si lo permites. No tiene anuncios, cuentas ni analíticas, y no pide permisos.", "Paperwren ne se connecte que pour rechercher des mises à jour, et seulement si vous l'autorisez. Pas de publicité, pas de compte, pas d'analyse, et aucune autorisation demandée.", "Paperwren выходит в сеть только для проверки обновлений и только с вашего разрешения. Нет рекламы, учётных записей и аналитики, и приложение не запрашивает разрешений.", "O Paperwren só se conecta para verificar atualizações, e apenas se você permitir. Não tem anúncios, contas nem análises, e não pede permissões."),
    ("Paperwren had to restart", "Paperwren کو دوبارہ شروع ہونا پڑا", "اضطُر Paperwren إلى إعادة التشغيل", "Paperwren 已重新启动", "Paperwren को फिर से शुरू करना पड़ा", "Paperwren tuvo que reiniciarse", "Paperwren a dû redémarrer", "Paperwren пришлось перезапустить", "O Paperwren precisou reiniciar"),
]

# Guidance shared by the tool library and editor.
from tool_ux import ROWS as TOOL_UX_ROWS
ROWS += TOOL_UX_ROWS

# The scanner.
from scan_ux import ROWS as SCAN_UX_ROWS
ROWS += SCAN_UX_ROWS

# Mark up, notes, compress and PDF to text.
from markup_ux import ROWS as MARKUP_UX_ROWS
ROWS += MARKUP_UX_ROWS

# Reading the words of a scan.
from ocr_ux import ROWS as OCR_UX_ROWS
ROWS += OCR_UX_ROWS

# Marking while reading, finding, measuring and reading the words of a page.
from reader_ux import ROWS as READER_UX_ROWS
ROWS += READER_UX_ROWS

# Controls for watermark, page numbers, pictures, protect and images.
from tool_controls_ux import ROWS as TOOL_CONTROLS_UX_ROWS
ROWS += TOOL_CONTROLS_UX_ROWS

# Words for a phone whose web engine is out of date.
from compat_ux import ROWS as COMPAT_UX_ROWS
ROWS += COMPAT_UX_ROWS

# Words for the fixes of the 2026-11 review: signing, full screen,
# cropping, errors and more.
from audit_ux import ROWS as AUDIT_UX_ROWS
ROWS += AUDIT_UX_ROWS

# Words for the 1.7.1 fixes: tabs and pictures added many at once.
from fixes_171_ux import ROWS as FIXES_171_UX_ROWS
ROWS += FIXES_171_UX_ROWS

# Words for Compress PDF in 1.8: a size to aim for, pages as pictures
# and keeping quality.
from compress_18 import ROWS as COMPRESS_18_ROWS
ROWS += COMPRESS_18_ROWS

# Words for reading in 1.8: what the bars do, and a phone's full screen.
from reading_18 import ROWS as READING_18_ROWS
ROWS += READING_18_ROWS

# Words for vCard contact cards in 1.8.
from vcf_18 import ROWS as VCF_18_ROWS
ROWS += VCF_18_ROWS

# Words for signatures and stamps from photos in 1.8: their own
# colours or one ink.
from ink_18 import ROWS as INK_18_ROWS
ROWS += INK_18_ROWS

# Words for saving a cropped copy in 1.8.
from crop_18 import ROWS as CROP_18_ROWS
ROWS += CROP_18_ROWS

# Words for opening 3D models (.glb) in 1.8.
from model_18 import ROWS as MODEL_18_ROWS
ROWS += MODEL_18_ROWS

# Words for renaming in 1.8: when only Paperwren's name for a file
# changes, and why a rename was refused.
from rename_18 import ROWS as RENAME_18_ROWS
ROWS += RENAME_18_ROWS
# Signing with a digital ID.
from digital_id import ROWS as DIGITAL_ID_ROWS
ROWS += DIGITAL_ID_ROWS

# Words for saying that a copy of a protected PDF keeps neither its
# password nor its limits.
from protected_18 import ROWS as PROTECTED_18_ROWS
ROWS += PROTECTED_18_ROWS

from state_local_fixes import ROWS as STATE_LOCAL_FIXES_ROWS
ROWS += STATE_LOCAL_FIXES_ROWS

from ux_motion import ROWS as UX_MOTION_ROWS
ROWS += UX_MOTION_ROWS

# The PDF tools say when a copy loses a digital signature (issue #91).
from signature_loss_warning import ROWS as SIGNATURE_LOSS_WARNING_ROWS
ROWS += SIGNATURE_LOSS_WARNING_ROWS

# Highlights visibility toggle (issue #100).
from issue_fixes import ROWS as ISSUE_FIXES_ROWS
ROWS += ISSUE_FIXES_ROWS

# Tools polish from the December UI review.
from ui_tools_polish import ROWS as UI_TOOLS_POLISH_ROWS
ROWS += UI_TOOLS_POLISH_ROWS

# Localized open-failure messages (separate named and unnamed templates).
from audit_fixes import REPLACED as AUDIT_FIXES_REPLACED, ROWS as AUDIT_FIXES_ROWS
ROWS = [row for row in ROWS if row[0] not in AUDIT_FIXES_REPLACED] + AUDIT_FIXES_ROWS

# Words for more than one window on a computer (#109).
from multi_window import ROWS as MULTI_WINDOW_ROWS
ROWS += MULTI_WINDOW_ROWS

# Android start fixes: no reopen after the page died, shared text.
from android_lifecycle_batch import ROWS as ANDROID_LIFECYCLE_BATCH_ROWS
ROWS += ANDROID_LIFECYCLE_BATCH_ROWS

# Locking notes with a Notes password (issue #108).
from note_lock import ROWS as NOTE_LOCK_ROWS
ROWS += NOTE_LOCK_ROWS

# Kept signatures that say the truth: a failed keep is said, and each
# kept picture has its own name (issue #102).
from signature_list_truth import ROWS as SIGNATURE_LIST_TRUTH_ROWS
ROWS += SIGNATURE_LIST_TRUTH_ROWS

# Up to 50 signatures, initials and stamps each, in a grid (#102).
from more_signatures import RETIRED as MORE_SIGNATURES_RETIRED, ROWS as MORE_SIGNATURES_ROWS
ROWS = [row for row in ROWS if row[0] not in MORE_SIGNATURES_RETIRED] + MORE_SIGNATURES_ROWS

# The face of typed text in Fill & sign: Plain or handwriting (#105).
from handwriting_text import ROWS as HANDWRITING_TEXT_ROWS
ROWS += HANDWRITING_TEXT_ROWS

# Checking a PDF's signatures on this device.
from signature_check import ROWS as SIGNATURE_CHECK_ROWS
ROWS += SIGNATURE_CHECK_ROWS

# Fill & sign: values that could not be written.
from pdf_tools_fidelity import ROWS as PDF_TOOLS_FIDELITY_ROWS
ROWS += PDF_TOOLS_FIDELITY_ROWS

# Side lock in the PDF view. Its rows carry Turkish as a tenth column.
from side_lock import ROWS as SIDE_LOCK_ROWS
ROWS += SIDE_LOCK_ROWS

# The reading pen: ink that fades, in the PDF viewer. Its rows carry
# Turkish as a tenth column.
from reading_pen import ROWS as READING_PEN_ROWS
ROWS += READING_PEN_ROWS

# Home and Tools find a tool by the word a person has for it. Its rows
# carry Turkish as a tenth column.
from home_and_tools import RETIRED as HOME_AND_TOOLS_RETIRED, ROWS as HOME_AND_TOOLS_ROWS
ROWS = [row for row in ROWS if row[0] not in HOME_AND_TOOLS_RETIRED] + HOME_AND_TOOLS_ROWS

# The viewer's menu, in groups. Its row carries Turkish as a tenth column.
from viewer_room import ROWS as VIEWER_ROOM_ROWS
ROWS += VIEWER_ROOM_ROWS

# The three-slide welcome, and signing with fewer steps.
from welcome_and_signing import RETIRED as WELCOME_RETIRED, ROWS as WELCOME_AND_SIGNING_ROWS
ROWS = [row for row in ROWS if row[0] not in WELCOME_RETIRED] + WELCOME_AND_SIGNING_ROWS

# The viewer after a review by two readers. Its rows carry Turkish as a
# tenth column.
from review_viewer import RETIRED as REVIEW_VIEWER_RETIRED, ROWS as REVIEW_VIEWER_ROWS
ROWS = [row for row in ROWS if row[0] not in REVIEW_VIEWER_RETIRED] + REVIEW_VIEWER_ROWS

# Drawings in a Word document. Its row carries Turkish as a tenth column.
from documents_right import ROWS as DOCUMENTS_RIGHT_ROWS
ROWS += DOCUMENTS_RIGHT_ROWS

# Plainer words, messages that say what to do next, and hidden details.
from plain_words import RETIRED as PLAIN_WORDS_RETIRED, ROWS as PLAIN_WORDS_ROWS
ROWS = [row for row in ROWS if row[0] not in PLAIN_WORDS_RETIRED] + PLAIN_WORDS_ROWS

# What two people found hard to read in the tools and on Home.
from review_tools import RETIRED as REVIEW_TOOLS_RETIRED, ROWS as REVIEW_TOOLS_ROWS
ROWS = [row for row in ROWS if row[0] not in REVIEW_TOOLS_RETIRED] + REVIEW_TOOLS_ROWS

# What the second round of two readers found.
from review_two import RETIRED as REVIEW_TWO_RETIRED, ROWS as REVIEW_TWO_ROWS
ROWS = [row for row in ROWS if row[0] not in REVIEW_TWO_RETIRED] + REVIEW_TWO_ROWS
from review_four import RETIRED as REVIEW_FOUR_RETIRED, ROWS as REVIEW_FOUR_ROWS
ROWS = [row for row in ROWS if row[0] not in REVIEW_FOUR_RETIRED] + REVIEW_FOUR_ROWS

from notes_safety import ROWS as NOTES_SAFETY_ROWS
ROWS += NOTES_SAFETY_ROWS

from notes_backup import RETIRED as NOTES_BACKUP_RETIRED, ROWS as NOTES_BACKUP_ROWS
ROWS = [row for row in ROWS if row[0] not in NOTES_BACKUP_RETIRED] + NOTES_BACKUP_ROWS

from audit_formats import ROWS as FORMAT_ROWS
from audit_native import RETIRED as NATIVE_RETIRED, ROWS as NATIVE_ROWS
from audit_site import RETIRED as SITE_RETIRED, ROWS as SITE_ROWS
from audit_storage import ROWS as STORAGE_ROWS
from audit_tools import RETIRED as TOOL_RETIRED, ROWS as TOOL_EXPORT_ROWS
from audit_viewer import ROWS as VIEWER_ROWS

AUDIT_RETIRED = NATIVE_RETIRED | SITE_RETIRED | TOOL_RETIRED
ROWS = [row for row in ROWS if row[0] not in AUDIT_RETIRED]
ROWS += FORMAT_ROWS + NATIVE_ROWS + SITE_ROWS + STORAGE_ROWS + TOOL_EXPORT_ROWS + VIEWER_ROWS

from second_storage import ROWS as COPY_ROWS
ROWS += COPY_ROWS

from export_review import ROWS as EXPORT_REVIEW_ROWS
ROWS += EXPORT_REVIEW_ROWS

from duplicate_marks import ROWS as DUPLICATE_ROWS
ROWS += DUPLICATE_ROWS

from document_tools import RETIRED as DOCUMENT_RETIRED, ROWS as DOCUMENT_ROWS
ROWS = [row for row in ROWS if row[0] not in DOCUMENT_RETIRED] + DOCUMENT_ROWS

from scan_card import ROWS as CARD_ROWS
from split_scan import ROWS as SPLIT_ROWS
from bilingual import ROWS as BILINGUAL_ROWS
ROWS += CARD_ROWS + SPLIT_ROWS + BILINGUAL_ROWS

from scan_word import ROWS as WORD_ROWS
from live_camera import ROWS as CAMERA_ROWS
ROWS += WORD_ROWS + CAMERA_ROWS

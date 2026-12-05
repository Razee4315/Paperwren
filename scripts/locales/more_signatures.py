"""Words for keeping up to 50 signatures, initials and stamps (#102): a
full list says how to make room, a grid with search, one forgotten with
Undo, and an optional name. Same language order as strings.py."""

# No longer used: each tile's bin is now "Forget {name}".
RETIRED = {"Forget this signature", "Forget this stamp"}

ROWS = [
    ("{n} signatures are kept, the most there can be. Forget one in the list to keep another.",
     "{n} دستخط محفوظ ہیں، جو زیادہ سے زیادہ حد ہے۔ ایک اور رکھنے کے لیے فہرست میں سے ایک بھلا دیں۔",
     "تم الاحتفاظ بـ {n} توقيعًا، وهو الحد الأقصى. انسَ واحدًا من القائمة للاحتفاظ بآخر.",
     "已保存 {n} 个签名，已达上限。请从列表中删除一个以保存新的签名。",
     "{n} हस्ताक्षर रखे हैं, जो अधिकतम सीमा है। दूसरा रखने के लिए सूची से एक भुला दें।",
     "Hay {n} firmas guardadas, el máximo posible. Olvida una de la lista para guardar otra.",
     "{n} signatures sont gardées, le maximum possible. Oubliez-en une dans la liste pour en garder une autre.",
     "Сохранено {n} подписей — это максимум. Забудьте одну из списка, чтобы сохранить другую.",
     "{n} assinaturas estão guardadas, o máximo possível. Esqueça uma da lista para guardar outra."),
    ("{n} initials are kept, the most there can be. Forget one in the list to keep another.",
     "{n} مخففات محفوظ ہیں، جو زیادہ سے زیادہ حد ہے۔ ایک اور رکھنے کے لیے فہرست میں سے ایک بھلا دیں۔",
     "تم الاحتفاظ بـ {n} من الأحرف الأولى، وهو الحد الأقصى. انسَ واحدًا من القائمة للاحتفاظ بآخر.",
     "已保存 {n} 个姓名缩写，已达上限。请从列表中删除一个以保存新的。",
     "{n} आद्याक्षर रखे हैं, जो अधिकतम सीमा है। दूसरा रखने के लिए सूची से एक भुला दें।",
     "Hay {n} iniciales guardadas, el máximo posible. Olvida unas de la lista para guardar otras.",
     "{n} initiales sont gardées, le maximum possible. Oubliez-en une dans la liste pour en garder une autre.",
     "Сохранено {n} инициалов — это максимум. Забудьте одни из списка, чтобы сохранить другие.",
     "{n} iniciais estão guardadas, o máximo possível. Esqueça uma da lista para guardar outra."),
    ("{n} stamps are kept, the most there can be. Forget one in the list to keep another.",
     "{n} مہریں محفوظ ہیں، جو زیادہ سے زیادہ حد ہے۔ ایک اور رکھنے کے لیے فہرست میں سے ایک بھلا دیں۔",
     "تم الاحتفاظ بـ {n} ختمًا، وهو الحد الأقصى. انسَ واحدًا من القائمة للاحتفاظ بآخر.",
     "已保存 {n} 个图章，已达上限。请从列表中删除一个以保存新的图章。",
     "{n} मुहरें रखी हैं, जो अधिकतम सीमा है। दूसरी रखने के लिए सूची से एक भुला दें।",
     "Hay {n} sellos guardados, el máximo posible. Olvida uno de la lista para guardar otro.",
     "{n} tampons sont gardés, le maximum possible. Oubliez-en un dans la liste pour en garder un autre.",
     "Сохранено {n} штампов — это максимум. Забудьте один из списка, чтобы сохранить другой.",
     "{n} carimbos estão guardados, o máximo possível. Esqueça um da lista para guardar outro."),
    ("Signature forgotten", "دستخط بھلا دیا گیا", "نُسي التوقيع", "已删除签名", "हस्ताक्षर भुला दिया गया", "Firma olvidada", "Signature oubliée", "Подпись забыта", "Assinatura esquecida"),
    ("Initials forgotten", "مخففات بھلا دیے گئے", "نُسيت الأحرف الأولى", "已删除姓名缩写", "आद्याक्षर भुला दिए गए", "Iniciales olvidadas", "Initiales oubliées", "Инициалы забыты", "Iniciais esquecidas"),
    ("Stamp forgotten", "مہر بھلا دی گئی", "نُسي الختم", "已删除图章", "मुहर भुला दी गई", "Sello olvidado", "Tampon oublié", "Штамп забыт", "Carimbo esquecido"),
    ("Forget {name}", "{name} بھول جائیں", "انسَ {name}", "删除 {name}", "{name} भूल जाएँ", "Olvidar {name}", "Oublier {name}", "Забыть: {name}", "Esquecer {name}"),
    ("Search your signatures", "اپنے دستخط تلاش کریں", "ابحث في تواقيعك", "搜索你的签名", "अपने हस्ताक्षर खोजें", "Busca en tus firmas", "Rechercher dans vos signatures", "Поиск по подписям", "Pesquisar nas suas assinaturas"),
    ("Search your initials", "اپنے مخففات تلاش کریں", "ابحث في أحرفك الأولى", "搜索你的姓名缩写", "अपने आद्याक्षर खोजें", "Busca en tus iniciales", "Rechercher dans vos initiales", "Поиск по инициалам", "Pesquisar nas suas iniciais"),
    ("Search your stamps", "اپنی مہریں تلاش کریں", "ابحث في أختامك", "搜索你的图章", "अपनी मुहरें खोजें", "Busca en tus sellos", "Rechercher dans vos tampons", "Поиск по штампам", "Pesquisar nos seus carimbos"),
    ("Name (optional)", "نام (اختیاری)", "الاسم (اختياري)", "名称（可选）", "नाम (वैकल्पिक)", "Nombre (opcional)", "Nom (facultatif)", "Имя (необязательно)", "Nome (opcional)"),
]

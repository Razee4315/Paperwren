"""Words changed after the fourth round of two readers. Same language
order as strings.py, with Turkish as a tenth column after Portuguese."""

RETIRED = {
    "Removed from recents",
    "Recents cleared and turned off",
    "Recents cleared",
    "sign signature signing fill form initials date",
    "Photograph each page, check its edges and pick a look, then save them all as one PDF.",
}

ROWS = [
    ("Removed from Recent files", "حالیہ فہرست سے ہٹا دیا گیا", "أُزيل من الأخيرة", "已从最近中移除", "हाल की सूची से हटाया गया", "Quitado de recientes", "Retiré des récents", "Убрано из недавних", "Removido dos recentes", "Son kullanılanlardan kaldırıldı"),
    ("Recent files cleared and turned off", "حالیہ فہرست صاف کر کے بند کر دی گئی", "مُسحت الأخيرة وأُوقفت", "已清除并关闭最近记录", "हाल की सूची साफ़ करके बंद कर दी गई", "Recientes borrados y desactivados", "Récents effacés et désactivés", "Недавние очищены и отключены", "Recentes limpos e desativados", "Son kullanılanlar temizlendi ve kapatıldı"),
    ("Recent files cleared", "حالیہ فہرست صاف ہو گئی", "مُسحت الأخيرة", "已清除最近记录", "हाल की सूची साफ़ हो गई", "Recientes borrados", "Récents effacés", "Недавние очищены", "Recentes limpos", "Son kullanılanlar temizlendi"),
    ("sign signature signing fill form initials date stamp", "دستخط سائن فارم پُر پر بھریں تاریخ مہر", "توقيع وقع إمضاء تعبئة نموذج استمارة تاريخ ختم", "签名 签字 签署 填写 填表 表格 日期 印章 盖章", "हस्ताक्षर साइन दस्तखत फ़ॉर्म फॉर्म भरें तारीख मुहर", "firma firmar rellenar formulario iniciales fecha sello", "signature signer remplir formulaire initiales paraphe date tampon", "подпись подписать роспись заполнить форма бланк анкета инициалы дата штамп", "assinatura assinar preencher formulário iniciais rubrica data carimbo", "imza imzala doldur form paraf tarih damga kaşe"),
    ("Placed on page {n}, on the line to sign", "صفحہ {n} پر دستخط کی لکیر پر رکھ دیا", "وُضع في صفحة {n} على سطر التوقيع", "已放在第 {n} 页的签名线上", "पृष्ठ {n} पर हस्ताक्षर की रेखा पर रखा गया", "Puesta en la página {n}, en la línea para firmar", "Placée page {n}, sur la ligne à signer", "Поставлено на странице {n}, на линии для подписи", "Colocada na página {n}, na linha para assinar", "{n}. sayfadaki imza çizgisine yerleştirildi"),
    ("No comments came with this PDF. Yours are in another list.", "اس PDF کے ساتھ کوئی تبصرہ نہیں آیا۔ آپ کے نوٹ الگ فہرست میں ہیں۔", "لم تأتِ تعليقات مع ملف PDF هذا. ملاحظاتك في قائمة أخرى.", "此 PDF 没有自带批注。您的标注在另一个列表中。", "इस PDF के साथ कोई टिप्पणी नहीं आई। आपकी टिप्पणियाँ दूसरी सूची में हैं।", "Este PDF no traía comentarios. Los tuyos están en otra lista.", "Ce PDF ne contenait aucun commentaire. Les vôtres sont dans une autre liste.", "В этом PDF не было комментариев. Ваши находятся в другом списке.", "Este PDF não trouxe comentários. Os seus estão em outra lista.", "Bu PDF ile yorum gelmedi. Sizinkiler başka bir listede."),
    ("Found", "موجود", "موجودة", "已发现", "मिला", "Encontrados", "Trouvées", "Есть", "Encontrados", "Bulundu"),
]

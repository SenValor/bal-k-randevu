/**
 * 🐟 Balık Sefası - WhatsApp Bildirim Sistemi (ŞABLONLU)
 * Firebase Functions v3 + Node.js 22
 * Updated: 2025-12-26 16:00 - Dynamic Token
 */

require("dotenv").config();
const functions = require("firebase-functions");
const admin = require("firebase-admin");

admin.initializeApp();

// Token - Doğrudan tanımlı (Firebase Functions v1 .env'i production'a yüklemez)
const META_TOKEN = "EAAMfyFpCzHsBSpY0kUmm9ZBpmjvHMDessAJQbcDlBYUozBNNUcKJMIL5DG15khxEjnqBPkfBtCuDQaWXAzHVCTnY8mOZChHoZCrH0z8uBa30ZCNzM6noToIZCqs4lH5ay0fy6ThglDhEC27mm2WkZA8mZC8L7jDAf1ZBjHdbBhvtPikiwf343VmCZBj5kYbqqR8bv75xYKi9eHJgTD6ZAPdDONEOVU9kaRKppLtCAjNpJl";
const META_PHONE = "797993213405372";

function getAccessToken() {
  return META_TOKEN;
}

function getPhoneId() {
  return META_PHONE;
}

console.log("🔥 META_ACCESS_TOKEN:", getAccessToken() ? "Var ✅" : "Yok ❌");
console.log("🔥 META_PHONE_ID:", getPhoneId() ? "Var ✅" : "Yok ❌");

// 📱 Telefon formatlama
function formatPhoneNumber(phone) {
  if (!phone) return "";
  const cleaned = phone.replace(/\D/g, "");
  if (cleaned.startsWith("0")) return "90" + cleaned.substring(1);
  if (cleaned.startsWith("90")) return cleaned;
  return "90" + cleaned;
}

// 📅 Türkçe tarih
function formatDateTurkish(dateString) {
  try {
    const date = new Date(dateString);
    return date.toLocaleDateString("tr-TR", {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "Europe/Istanbul",
    });
  } catch {
    return dateString;
  }
}

// 🐟 Akşam / Gece (yemli) turlarında müşteriye yem notu
const BAIT_NOTE = "⚠️ YEM TEDARİĞİ TARAFINIZA AİTTİR. KİŞİ BAŞI 1KG TAZE HAMSİ ALMANIZ GEREKMEKTEDİR.";

// "Akşam Yemli Turu(...) (19:00 - 01:00)" → akşam/gece turu mu?
// Önce tur adına bakar; ad belirsizse başlangıç saatine düşer (19:00 ve sonrası / 06:00 öncesi).
function isEveningOrNightTour(timeSlotDisplay) {
  if (!timeSlotDisplay || typeof timeSlotDisplay !== "string") return false;
  const name = timeSlotDisplay.split("(")[0].toLocaleLowerCase("tr-TR");
  if (/akşam|aksam|gece|yemli/.test(name)) return true;
  if (/sabah|sabab|öğlen|oglen|gündüz|gunduz|çapari|capari/.test(name)) return false;
  const m = timeSlotDisplay.match(/(\d{2}):\d{2}\s*-\s*\d{2}:\d{2}/);
  if (!m) return false;
  const startHour = parseInt(m[1], 10);
  return startHour >= 19 || startHour < 6;
}

/**
 * ✅ Rezervasyon Onaylandığında Şablonlu Mesaj Gönder
 */
exports.onReservationApproved = functions
  .region("us-central1")
  .firestore.document("reservations/{reservationId}")
  .onUpdate(async (change, context) => {
    try {
      const before = change.before.data();
      const after = change.after.data();
      const id = context.params.reservationId;

      console.log(`🔔 Rezervasyon güncellendi: ${id}`);
      console.log(`📊 Status: ${before.status} → ${after.status}`);
      console.log(`📋 Rezervasyon detayları:`, {
        status: after.status,
        whatsappSent: after.whatsappSent,
        userName: after.userName,
        userPhone: after.userPhone,
        reservationNumber: after.reservationNumber
      });

      if (after.status !== "confirmed") {
        console.log(`⏭️ Atlandı: Status confirmed değil (${after.status})`);
        return;
      }
      if (after.whatsappSent === true) {
        console.log(`⏭️ Atlandı: WhatsApp zaten gönderilmiş`);
        return;
      }
      if (before.status === "confirmed" && after.status === "confirmed") {
        console.log(`⏭️ Atlandı: Status zaten confirmed'di`);
        return;
      }

      const {
        userName = "Değerli Müşterimiz",
        userPhone,
        date,
        timeSlotDisplay = "Belirtilmemiş",
        boatName = "BALIK SEFASI",
        reservationNumber = "BS-XXXX",
        boatMapsLink = "",
        timeSlotMapsLink = "", // Saat dilimine özel konum
      } = after;
      
      // Saat dilimine özel konum varsa onu kullan, yoksa tekne konumunu kullan
      const locationLink = timeSlotMapsLink || boatMapsLink;

      if (!userPhone) {
        await change.after.ref.update({
          whatsappSent: false,
          whatsappError: "Telefon numarası eksik",
          whatsappSentAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        return;
      }

      const formattedPhone = formatPhoneNumber(userPhone);
      const formattedDate = formatDateTurkish(date);

      let {
        boatResponsibleName = "",
        boatResponsiblePhone = "",
      } = after;

      // Rezervasyonda sorumlu bilgisi yoksa (ör. mobil uygulamadan gelen eski kayıtlar) tekneden al
      if ((!boatResponsibleName || !boatResponsiblePhone) && after.boatId) {
        try {
          const boatSnap = await admin.firestore().collection("boats").doc(String(after.boatId)).get();
          const boat = boatSnap.exists ? boatSnap.data() : null;
          if (boat) {
            boatResponsibleName = boatResponsibleName || boat.responsibleName || "";
            boatResponsiblePhone = boatResponsiblePhone || boat.responsiblePhone || "";
          }
        } catch (boatErr) {
          console.error("⚠️ Tekne sorumlusu okunamadı:", boatErr.message);
        }
      }

      // Akşam/gece turlarında yem notunu saat satırına ekle
      // (Meta şablonu sabit olduğu için not, saat parametresinin sonuna eklenir; parametrede satır sonu olamaz)
      const timeSlotText = isEveningOrNightTour(timeSlotDisplay)
        ? `${timeSlotDisplay} — ${BAIT_NOTE}`
        : timeSlotDisplay;

      console.log(`📱 Formatlanmış telefon: +${formattedPhone}`);

      // 🚀 TEMPLATE mesajı gönder - Token'ı dinamik al
      const currentToken = getAccessToken();
      const currentPhoneId = getPhoneId();

      console.log("🔑 Token ilk 20 karakter:", currentToken?.substring(0, 20));

      const apiUrl = `https://graph.facebook.com/v22.0/${currentPhoneId}/messages`;

      const seats = Array.isArray(after.selectedSeats) ? after.selectedSeats : [];
      const seatsText = seats.length > 0 ? seats.join(", ") : "-";
      const peopleCount = String(after.totalPeople || seats.length || "-");
      const locationText = locationLink || "Konum bilgisi bulunamadı";

      const sendTemplate = (name, values) => fetch(apiUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${currentToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to: formattedPhone,
          type: "template",
          template: {
            name,
            language: { code: "tr" },
            components: [
              {
                type: "body",
                parameters: values.map((text) => ({ type: "text", text })),
              },
            ],
          },
        }),
      });

      // Yeni şablon (v2): isim → tarih → saat → tekne → kişi → koltuk → rez no → konum → sorumlu → sorumlu tel
      let response = await sendTemplate("reservation_confirmation_v2", [
        userName,
        formattedDate,
        timeSlotText,
        boatName,
        peopleCount,
        seatsText,
        reservationNumber,
        locationText,
        boatResponsibleName || "-",
        boatResponsiblePhone || "-",
      ]);
      let data = await response.json();

      // v2 henüz Meta'da onaylanmadıysa (132001: şablon yok, 132000: parametre uyuşmazlığı) eski şablona düş
      const errCode = data && data.error && data.error.code;
      if (!response.ok && (errCode === 132001 || errCode === 132000)) {
        console.warn("⚠️ reservation_confirmation_v2 kullanılamadı, eski şablona düşülüyor:", errCode);
        response = await sendTemplate("reservation_confirmation", [
          userName,
          formattedDate,
          timeSlotText,
          boatName,
          reservationNumber,
          locationText,
          boatResponsibleName || "-",
          boatResponsiblePhone || "-",
        ]);
        data = await response.json();
      }

      console.log("📡 WhatsApp API Response:", {
        status: response.status,
        ok: response.ok,
        data: JSON.stringify(data)
      });

      if (response.ok && data.messages) {
        console.log("✅ WhatsApp TEMPLATE mesajı gönderildi!");
        console.log("📨 Message ID:", data.messages[0]?.id);
        await change.after.ref.update({
          whatsappSent: true,
          whatsappSentAt: admin.firestore.FieldValue.serverTimestamp(),
          whatsappMessageId: data.messages[0]?.id || null,
          whatsappPhone: formattedPhone,
        });
      } else {
        console.error("❌ WhatsApp API hatası:", {
          status: response.status,
          error: data.error,
          fullResponse: data
        });
        await change.after.ref.update({
          whatsappSent: false,
          whatsappError: JSON.stringify(data.error) || "API hatası",
          whatsappSentAt: admin.firestore.FieldValue.serverTimestamp(),
        });
      }
    } catch (err) {
      console.error("❌ Function hatası:", err);
      await change.after.ref.update({
        whatsappSent: false,
        whatsappError: err.message,
        whatsappSentAt: admin.firestore.FieldValue.serverTimestamp(),
      });
    }
  });

/**
 * ❌ Rezervasyon İptal Edildiğinde ŞABLONLU Mesaj Gönder
 */
exports.onReservationCancelled = functions
  .region("us-central1")
  .firestore.document("reservations/{reservationId}")
  .onUpdate(async (change, context) => {
    try {
      const before = change.before.data();
      const after = change.after.data();
      const id = context.params.reservationId;

      console.log(`🛑 Rezervasyon iptal edildi: ${id}`);
      console.log(`📊 Status: ${before.status} → ${after.status}`);

      if (after.status !== "cancelled") return;
      if (after.whatsappCancelSent === true) return;
      if (before.status === "cancelled" && after.status === "cancelled") return;

      const {
        userName = "Değerli Müşterimiz",
        userPhone,
        date,
        timeSlotDisplay = "Belirtilmemiş",
        boatName = "BALIK SEFASI",
        reservationNumber = "BS-XXXX",
        boatMapsLink = "",
        timeSlotMapsLink = "", // Saat dilimine özel konum
      } = after;
      
      // Saat dilimine özel konum varsa onu kullan, yoksa tekne konumunu kullan
      const locationLink = timeSlotMapsLink || boatMapsLink;

      if (!userPhone) {
        await change.after.ref.update({
          whatsappCancelSent: false,
          whatsappCancelError: "Telefon numarası eksik",
        });
        return;
      }

      const formattedPhone = formatPhoneNumber(userPhone);
      const formattedDate = formatDateTurkish(date);
      
      // Token'ı dinamik al
      const currentToken = getAccessToken();
      const currentPhoneId = getPhoneId();
      
      const apiUrl = `https://graph.facebook.com/v22.0/${currentPhoneId}/messages`;

      // 🚀 TEMPLATE mesajı gönder
      const response = await fetch(apiUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${currentToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to: formattedPhone,
          type: "template",
          template: {
            name: "reservation_cancellation", // ✅ Meta’daki iptal şablon adı
            language: { code: "tr" },
            components: [
              {
                type: "body",
                parameters: [
                  { type: "text", text: userName },
                  { type: "text", text: formattedDate },
                  { type: "text", text: timeSlotDisplay },
                  { type: "text", text: boatName },
                  { type: "text", text: reservationNumber },
                  { type: "text", text: locationLink || "Konum bilgisi bulunamadı" },
                ],
              },
            ],
          },
        }),
      });

      const data = await response.json();

      if (response.ok && data.messages) {
        console.log("✅ WhatsApp İPTAL TEMPLATE mesajı gönderildi!");
        await change.after.ref.update({
          whatsappCancelSent: true,
          whatsappCancelSentAt: admin.firestore.FieldValue.serverTimestamp(),
          whatsappCancelMessageId: data.messages[0]?.id || null,
        });
      } else {
        console.error("❌ WhatsApp API hatası:", data);
        await change.after.ref.update({
          whatsappCancelSent: false,
          whatsappCancelError: data.error?.message || "API hatası",
        });
      }
    } catch (err) {
      console.error("❌ İptal function hatası:", err);
    }
  });

// ============================================================
// 📩 WHATSAPP WEBHOOK - Gelen Mesajları Yakala ve Otomatik Cevap Ver
// ============================================================

// Environment variables - Production'da functions.config() kullan
const WA_VERIFY_TOKEN = functions.config().wa?.verify_token || process.env.WA_VERIFY_TOKEN || "baliksefasi_webhook_2024";
function getWaToken() {
  return functions.config().wa?.token || process.env.WA_TOKEN || getAccessToken();
}
function getWaPhoneNumberId() {
  return functions.config().wa?.phone_number_id || process.env.WA_PHONE_NUMBER_ID || getPhoneId();
}

// İptal/değişiklik anahtar kelimeleri
const CANCEL_KEYWORDS = ["iptal", "cancel", "vazgeç", "vazgec", "değiş", "degis", "değişiklik", "degisiklik"];

/**
 * Mesaj içeriğinde iptal/değişiklik kelimesi var mı kontrol et
 * Türkçe karakterler için özel lowercase işlemi
 */
function containsCancelKeyword(message) {
  if (!message) return false;
  // Türkçe İ -> i ve I -> ı dönüşümü için toLocaleLowerCase('tr-TR') kullan
  const lowerMessage = message.toLocaleLowerCase('tr-TR').trim();
  return CANCEL_KEYWORDS.some(keyword => lowerMessage.includes(keyword));
}

/**
 * WhatsApp'a otomatik cevap gönder (text mesajı - 24 saat penceresi içinde)
 */
async function sendAutoReply(to, messageText) {
  try {
    const apiUrl = `https://graph.facebook.com/v22.0/${getWaPhoneNumberId()}/messages`;
    
    const response = await fetch(apiUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${getWaToken()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: to,
        type: "text",
        text: {
          preview_url: false,
          body: messageText,
        },
      }),
    });

    const data = await response.json();

    if (response.ok && data.messages) {
      console.log("✅ Otomatik cevap gönderildi:", to);
      return true;
    } else {
      console.error("❌ Otomatik cevap gönderilemedi:", data);
      return false;
    }
  } catch (err) {
    console.error("❌ sendAutoReply hatası:", err.message);
    return false;
  }
}

/**
 * 🔗 WhatsApp Webhook Endpoint
 * GET  → Meta doğrulama (hub.challenge)
 * POST → Gelen mesajları yakala ve otomatik cevap ver
 */
exports.whatsappWebhook = functions
  .region("us-central1")
  .https.onRequest(async (req, res) => {
    // ============ GET: Meta Webhook Doğrulama ============
    if (req.method === "GET") {
      const mode = req.query["hub.mode"];
      const token = req.query["hub.verify_token"];
      const challenge = req.query["hub.challenge"];

      console.log("🔐 Webhook doğrulama isteği alındı");

      if (mode === "subscribe" && token === WA_VERIFY_TOKEN) {
        console.log("✅ Webhook doğrulandı!");
        res.status(200).send(challenge);
      } else {
        console.error("❌ Webhook doğrulama başarısız - Token eşleşmiyor");
        res.status(403).send("Forbidden");
      }
      return;
    }

    // ============ POST: Gelen Mesajları İşle ============
    if (req.method === "POST") {
      try {
        const body = req.body;

        // Meta'nın beklediği 200 OK'u hemen dön (timeout önleme)
        res.status(200).send("EVENT_RECEIVED");

        // Webhook payload kontrolü
        if (!body || !body.object || body.object !== "whatsapp_business_account") {
          console.log("ℹ️ WhatsApp dışı webhook, atlanıyor");
          return;
        }

        // Entry ve changes kontrolü
        const entry = body.entry?.[0];
        const changes = entry?.changes?.[0];
        const value = changes?.value;

        if (!value) {
          console.log("ℹ️ Value bulunamadı, atlanıyor");
          return;
        }

        // 📬 Teslim durumu bildirimleri (sent / delivered / read / failed)
        const statuses = value.statuses;
        if (Array.isArray(statuses) && statuses.length > 0) {
          for (const st of statuses) {
            const errors = Array.isArray(st.errors) ? st.errors : [];
            if (st.status === "failed") {
              console.error("❌ WhatsApp teslim HATASI:", JSON.stringify({
                id: st.id,
                to: st.recipient_id,
                errors,
              }));
            } else {
              console.log(`📬 WhatsApp durum: ${st.status} | ${st.id}`);
            }
            try {
              await admin.firestore().collection("whatsapp_statuses").add({
                messageId: st.id || null,
                status: st.status || null,
                recipient: st.recipient_id || null,
                errorCode: errors[0]?.code ?? null,
                errorTitle: errors[0]?.title ?? null,
                errorDetails: errors[0]?.error_data?.details ?? errors[0]?.message ?? null,
                pricingCategory: st.pricing?.category ?? null,
                timestamp: admin.firestore.FieldValue.serverTimestamp(),
              });
            } catch (dbErr) {
              console.error("⚠️ Durum kaydı hatası:", dbErr.message);
            }
          }
        }

        // Mesaj kontrolü
        const messages = value.messages;
        if (!messages || messages.length === 0) {
          if (!statuses) console.log("ℹ️ Mesaj ve durum yok, atlanıyor");
          return;
        }

        // Her mesajı işle
        for (const message of messages) {
          const from = message.from; // Gönderen telefon numarası
          const messageType = message.type;
          const timestamp = message.timestamp;

          console.log(`📩 Gelen mesaj: ${from} | Tip: ${messageType} | Zaman: ${timestamp}`);

          // Sadece text mesajlarını işle
          if (messageType !== "text") {
            console.log(`ℹ️ Text olmayan mesaj tipi: ${messageType}, genel cevap gönderiliyor`);
            
            // Text olmayan mesajlar için genel cevap
            const generalReply = `⚠️ *Otomatik Bilgilendirme*

Bu hat mesaj okumaz.

📌 *Tüm işlemler için:*
https://baliksefasi.com/rezervasyon-sorgula

📞 *Destek:* +90 531 089 25 37`;

            await sendAutoReply(from, generalReply);
            continue;
          }

          // Text mesaj içeriği
          const textBody = message.text?.body || "";
          console.log(`💬 Mesaj içeriği: "${textBody}"`);

          // İptal/değişiklik kelimesi var mı?
          const isCancelRequest = containsCancelKeyword(textBody);

          let replyMessage;

          if (isCancelRequest) {
            console.log("🚨 İptal/Değişiklik talebi tespit edildi!");
            
            replyMessage = `⚠️ *Otomatik Bilgilendirme*

Bu hat mesaj okumaz.

❌ *İptal / Değişiklik işlemleri sadece buradan yapılır:*
https://baliksefasi.com/rezervasyon-sorgula

📞 *Destek:* +90 531 089 25 37`;
          } else {
            console.log("ℹ️ Genel mesaj, standart cevap gönderiliyor");
            
            replyMessage = `⚠️ *Otomatik Bilgilendirme*

Bu hat mesaj okumaz.

📌 *Tüm işlemler için:*
https://baliksefasi.com/rezervasyon-sorgula

📞 *Destek:* +90 531 089 25 37`;
          }

          // Otomatik cevap gönder
          await sendAutoReply(from, replyMessage);

          // Gelen mesajı Firestore'a kaydet (opsiyonel - debug için)
          try {
            await admin.firestore().collection("whatsapp_incoming").add({
              from: from,
              message: textBody,
              messageType: messageType,
              isCancelRequest: isCancelRequest,
              timestamp: admin.firestore.FieldValue.serverTimestamp(),
              rawTimestamp: timestamp,
              replySent: true,
            });
            console.log("📝 Mesaj Firestore'a kaydedildi");
          } catch (dbErr) {
            console.error("⚠️ Firestore kayıt hatası (kritik değil):", dbErr.message);
          }
        }

      } catch (err) {
        console.error("❌ Webhook POST hatası:", err.message);
        // Hata olsa bile 200 dönmüş olduk (timeout önleme)
      }
      return;
    }

    // Diğer HTTP metodları
    res.status(405).send("Method Not Allowed");
  });

// ============================================================
// 📢 DUYURU BİLDİRİMİ - Yeni duyuru oluşturulunca push gönder
// ============================================================

/**
 * announcements koleksiyonuna yeni belge eklenince
 * expoPushToken kayıtlı tüm kullanıcılara Expo push bildirimi gönderir.
 * Uygulama öldürülmüş/arka planda olsa da OS bildirimi gösterir.
 */
exports.onAnnouncementCreated = functions
  .region("us-central1")
  .firestore.document("announcements/{announcementId}")
  .onCreate(async (snap, context) => {
    try {
      const ann = snap.data();
      const announcementId = context.params.announcementId;

      if (!ann.isActive) {
        console.log("ℹ️ Duyuru aktif değil, bildirim gönderilmiyor.");
        return null;
      }

      console.log(`🔔 Yeni duyuru: ${announcementId} — "${ann.title}"`);

      // expoPushToken kayıtlı tüm kullanıcıları çek
      const usersSnap = await admin.firestore().collection("users").get();

      const tokens = [];
      usersSnap.forEach((doc) => {
        const token = doc.data().expoPushToken;
        if (token && typeof token === "string" && token.startsWith("ExponentPushToken[")) {
          tokens.push(token);
        }
      });

      if (tokens.length === 0) {
        console.log("ℹ️ Push token bulunan kullanıcı yok.");
        return null;
      }

      console.log(`📱 ${tokens.length} kullanıcıya bildirim gönderiliyor...`);

      const title = `${ann.emoji || "📢"} ${ann.title}`;
      const body = ann.body || "";

      // Expo Push API en fazla 100 mesaj kabul eder; batch'lere böl
      const BATCH = 100;
      for (let i = 0; i < tokens.length; i += BATCH) {
        const chunk = tokens.slice(i, i + BATCH).map((to) => ({
          to,
          title,
          body,
          data: { announcementId },
          sound: "default",
        }));

        const response = await fetch("https://exp.host/--/api/v2/push/send", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Accept": "application/json",
            "Accept-Encoding": "gzip, deflate",
          },
          body: JSON.stringify(chunk),
        });

        const result = await response.json();
        console.log(`📊 Batch ${Math.floor(i / BATCH) + 1}:`, JSON.stringify(result));
      }

      console.log("✅ Tüm push bildirimleri gönderildi.");
      return null;
    } catch (err) {
      console.error("❌ onAnnouncementCreated hatası:", err.message);
      return null;
    }
  });

// ============================================================
// 🧹 OTOMATIK TEMİZLEME - Süresi Dolmuş Doğrulama Kodları
// ============================================================

/**
 * Her 1 saatte bir süresi dolmuş doğrulama kodlarını temizle
 */
exports.cleanExpiredVerificationCodes = functions
  .region("us-central1")
  .pubsub.schedule("every 1 hours")
  .onRun(async (context) => {
    try {
      console.log("🧹 Süresi dolmuş doğrulama kodları temizleniyor...");
      
      const now = admin.firestore.Timestamp.now();
      
      const expiredQuery = await admin
        .firestore()
        .collection("verification_codes")
        .where("expiresAt", "<", now)
        .get();
      
      if (expiredQuery.empty) {
        console.log("✅ Temizlenecek kod yok");
        return null;
      }
      
      const batch = admin.firestore().batch();
      expiredQuery.docs.forEach((doc) => {
        batch.delete(doc.ref);
      });
      
      await batch.commit();
      console.log(`🧹 ${expiredQuery.size} süresi dolmuş kod silindi`);
      
      return null;
    } catch (error) {
      console.error("❌ Temizleme hatası:", error);
      return null;
    }
  });

// ============================================================
// 🛡️ ÇİFT REZERVASYON KORUMASI (Sunucu Tarafı Güvenlik Ağı)
// ============================================================

// "Tur Adı (07:30 - 12:30)" formatından saat aralığını çıkarır
function extractTimeRangeGuard(display) {
  if (!display || typeof display !== "string") return null;
  const m = display.match(/(\d{2}:\d{2})\s*-\s*(\d{2}:\d{2})/);
  return m ? `${m[1]}-${m[2]}` : null;
}

// Mobil uygulamadaki slotMatches ile aynı mantık:
// Her iki tarafta saat aralığı varsa KESİN karşılaştır (farklıysa false döner).
// Sadece biri eksikse timeSlotId'ye düş.
function slotsMatchGuard(resDisplay, resSlotId, targetDisplay, targetSlotId) {
  const targetRange = extractTimeRangeGuard(targetDisplay);
  const resRange = extractTimeRangeGuard(resDisplay);
  // Her iki tarafta saat aralığı varsa kesin cevap — farklıysa ERKEN false döner
  if (targetRange && resRange) return targetRange === resRange;
  // En az biri eksikse timeSlotId ile karşılaştır
  if (
    resSlotId !== undefined && resSlotId !== null &&
    targetSlotId !== undefined && targetSlotId !== null &&
    String(resSlotId) === String(targetSlotId)
  ) return true;
  return false;
}

/**
 * Yeni rezervasyon oluşturulduğunda aynı tekne/tarih/slot içinde koltuk
 * çakışması olup olmadığını kontrol eder. Çakışma varsa SONRA gelen
 * rezervasyonu otomatik iptal eder (status: cancelled).
 * Eski uygulama sürümleri, web ve admin panel dahil TÜM kanalları kapsar.
 * İptal, mevcut onReservationCancelled tetikleyicisi üzerinden müşteriye
 * WhatsApp bilgilendirmesi de gönderir.
 */
exports.onReservationCreatedGuard = functions
  .region("us-central1")
  .firestore.document("reservations/{reservationId}")
  .onCreate(async (snap, context) => {
    try {
      const data = snap.data();
      const id = context.params.reservationId;

      if (!data) return null;
      if (!["pending", "confirmed"].includes(data.status)) return null;
      if (!Array.isArray(data.selectedSeats) || data.selectedSeats.length === 0) return null;
      if (!data.boatId || !data.date) return null;

      const db = admin.firestore();
      const qs = await db
        .collection("reservations")
        .where("boatId", "==", data.boatId)
        .where("date", "==", data.date)
        .where("status", "in", ["pending", "confirmed"])
        .get();

      const myCreatedAt = data.createdAt || snap.createTime.toDate().toISOString();
      const conflictSeats = new Set();

      qs.forEach((d) => {
        if (d.id === id) return;
        const r = d.data();
        if (!slotsMatchGuard(r.timeSlotDisplay, r.timeSlotId, data.timeSlotDisplay, data.timeSlotId)) return;

        // Sadece BİZDEN ÖNCE oluşturulmuş rezervasyonlara karşı iptal ederiz.
        // (Aynı anda oluşan çiftte deterministik sıralama: createdAt, eşitse doc id)
        const otherCreatedAt = r.createdAt || "";
        const otherIsEarlier =
          otherCreatedAt < myCreatedAt ||
          (otherCreatedAt === myCreatedAt && d.id < id);
        if (!otherIsEarlier) return;

        const otherSeats = Array.isArray(r.selectedSeats) ? r.selectedSeats : [];
        data.selectedSeats.forEach((s) => {
          if (otherSeats.includes(s)) conflictSeats.add(s);
        });
      });

      if (conflictSeats.size === 0) {
        console.log(`✅ Guard: ${id} çakışma yok.`);
        return null;
      }

      const seatsStr = [...conflictSeats].join(", ");
      console.log(`🛑 Guard: ${id} rezervasyonunda koltuk çakışması (${seatsStr}) — otomatik iptal ediliyor.`);

      // 1) Sonra gelen rezervasyonu iptal et
      await snap.ref.update({
        status: "cancelled",
        cancelReason: `Otomatik iptal: koltuk çakışması (${seatsStr})`,
        autoCancelled: true,
        updatedAt: new Date().toISOString(),
      });

      // 2) Koltuk kilidindeki girdilerini temizle (mobil kilit sistemi)
      try {
        const range = extractTimeRangeGuard(data.timeSlotDisplay);
        const lockId = `${data.boatId}_${data.date}_${range || `slot${data.timeSlotId}`}`;
        const lockRef = db.collection("seatLocks").doc(lockId);
        await db.runTransaction(async (tx) => {
          const lockSnap = await tx.get(lockRef);
          if (!lockSnap.exists) return;
          const seats = { ...(lockSnap.data().seats || {}) };
          let changed = false;
          for (const key of Object.keys(seats)) {
            if (seats[key] && seats[key].r === id) {
              delete seats[key];
              changed = true;
            }
          }
          if (changed) tx.set(lockRef, { seats });
        });
      } catch (lockErr) {
        console.error("⚠️ Guard: kilit temizleme hatası:", lockErr.message);
      }

      // 3) Kullanıcıya push bildirimi gönder (best-effort)
      try {
        if (data.userId && data.userId !== "admin-manual") {
          const userSnap = await db.collection("users").doc(data.userId).get();
          const token = userSnap.exists ? userSnap.data().expoPushToken : null;
          if (token && typeof token === "string" && token.startsWith("ExponentPushToken[")) {
            await fetch("https://exp.host/--/api/v2/push/send", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "Accept": "application/json",
              },
              body: JSON.stringify({
                to: token,
                title: "⚠️ Rezervasyonunuz İptal Edildi",
                body: `Seçtiğiniz koltuk(lar) (${seatsStr}) başka bir müşteri tarafından daha önce alındığı için ${data.reservationNumber || ""} numaralı rezervasyonunuz iptal edildi. Lütfen farklı koltuk seçerek tekrar deneyin.`,
                data: { reservationId: id },
                sound: "default",
              }),
            });
            console.log("📱 Guard: iptal push bildirimi gönderildi.");
          }
        }
      } catch (pushErr) {
        console.error("⚠️ Guard: push gönderme hatası:", pushErr.message);
      }

      return null;
    } catch (error) {
      console.error("❌ onReservationCreatedGuard hatası:", error);
      return null;
    }
  });

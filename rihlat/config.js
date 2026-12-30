// Firebase web settings for رحلات النسيم. These values are public by design;
// Firestore security rules decide who can read or write.
self.NASEEM = {
  firebase: {
    apiKey: "AIzaSyA0U5dYLWofj4tnj4SptN8DCQQCCXSDuWk",
    authDomain: "naseem-rihlat.firebaseapp.com",
    projectId: "naseem-rihlat",
    storageBucket: "naseem-rihlat.firebasestorage.app",
    messagingSenderId: "653351622764",
    appId: "1:653351622764:web:c5bef1419c286e89bfe049"
  },
  vapidKey: "BGQLj47hlbHkrs_A43ZnnXgeqI3lrq5EHAFlszlW9pQ4noDZLq1_0oFkjolju-Pk7OxceRngpzocDrA9mimHmtY",
  ownerEmail: "abdofawzy8999@gmail.com",
  companyWhatsApp: "01021762000",
  autoWhatsApp: false, // true = confirmations & reminders go out automatically from the linked WhatsApp number
  sdk: "12.3.0",
  recaptchaKey: "6Lf0AAAuAAAAANxzoaSDALo9eejI2af-qQvC3-Kn",
  aiModels: ["gemini-flash-lite-latest", "gemini-flash-latest"],
  claudeUrl: "https://naseem-claude.abdofawzy8999.workers.dev/", // team-chat AI (Claude via our Cloudflare Worker; Gemini is the fallback)
  claudeModel: "haiku"
};

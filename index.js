const admin = require('firebase-admin');
const fetch = require('node-fetch');

// 1. Initialize Firebase Admin
// Paste your Service Account JSON contents here OR provide a path to the JSON file
const serviceAccount = require("./serviceAccountKey.json");

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount)
});

const db = admin.firestore();

/**
 * Main Check Logic
 */
async function runWhatsAppAutomation() {
    console.log(`[${new Date().toISOString()}] Checking upcoming programs...`);
    try {
        const configDoc = await db.collection('config').doc('whatsapp').get();
        if (!configDoc.exists || !configDoc.data().enabled) {
            console.log("WhatsApp Automation is disabled in settings.");
            return;
        }
                
        const settings = configDoc.data();
        const now = new Date();
        const thresholdStart = new Date(now.getTime() + 5 * 60 * 1000); // 5 mins ahead
        const thresholdEnd = new Date(now.getTime() + 15 * 60 * 1000);  // 15 mins ahead

        const querySnap = await db.collection('programs')
            .where('status', '==', true)
            .where('judgeAlertSent', '==', false)
            .get();

        for (const progDoc of querySnap.docs) {
            const prog = progDoc.data();
            if (!prog.time) continue;
                    
            const progTime = new Date(prog.time);
            if (progTime >= thresholdStart && progTime <= thresholdEnd) {
                console.log(`Alerting for program: ${prog.code} - ${prog.name}`);
                
                const judgeIds = [];
                for(let i=1; i<=(prog.judgeCount || 2); i++) {
                    if (prog[`judge${i}Id`]) judgeIds.push(prog[`judge${i}Id`]);
                }

                if (judgeIds.length === 0) {
                    await db.collection('programs').doc(progDoc.id).update({ judgeAlertSent: true });
                    continue;
                }

                for (const jId of judgeIds) {
                    const jDoc = await db.collection('judges').doc(jId).get();
                    if (jDoc.exists) {
                        const judge = jDoc.data();
                        const phone = judge.whatsapp?.replace(/[\s\+]/g, '');
                        if (!phone) continue;

                        const venueDoc = prog.venueId ? (await db.collection('venues').doc(prog.venueId).get()) : null;
                        const venueName = venueDoc && venueDoc.exists ? venueDoc.data().name : (prog.venue || 'Main Stage');

                        let msg = settings.template || "Hi {NAME}, your program {PROG} starts in 10 mins at {VENUE}.";
                        msg = msg.replace(/{NAME}/g, judge.name)
                                 .replace(/{PROG}/g, prog.name)
                                 .replace(/{CODE}/g, prog.code || '')
                                 .replace(/{VENUE}/g, venueName);

                        // Call WhatsApp API (supporting UltraMsg/Interakt/Wati)
                        const url = settings.apiUrl || `https://api.ultramsg.com/${settings.instanceId}/messages/chat`;
                        try {
                            const res = await fetch(url, {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                                body: `token=${settings.token}&to=${phone}&body=${encodeURIComponent(msg)}`
                            });
                            if(res.ok) console.log(`Alert sent to ${judge.name} at ${phone}`);
                        } catch(e) { console.error("API Error:", e); }
                    }
                }

                await db.collection('programs').doc(progDoc.id).update({ 
                    judgeAlertSent: true,
                    alertSentAt: admin.firestore.FieldValue.serverTimestamp()
                });
            }
            
        }
    } catch (err) { console.error("Automation Logic Error:", err); }
}

/**
 * Periodically run the check (every 2 minutes)
 */
setInterval(runWhatsAppAutomation, 120000);
runWhatsAppAutomation();

console.log("WhatsApp Automation Bot Started!");

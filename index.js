import makeWASocket, {
    DisconnectReason,
    useMultiFileAuthState
} from "@whiskeysockets/baileys";

import fs from "fs";
import qrcode from "qrcode-terminal";

// ==================== الإعدادات ====================

const BOT_NUMBER = "212626177205";
const BOT_NAME = "THORFINN";

const DEVELOPER_IDS = [
    "142387393359991@lid",
    "212635070835@s.whatsapp.net"
];

const AUTH_DIR = "./auth_info";
const WARNINGS_FILE = "./warnings.json";
const MUTE_FILE = "./muted.json";
const SETTINGS_FILE = "./group_settings.json";
const STATS_FILE = "./member_stats.json";

const ALLOWED_GROUPS = [
    "120363433370175703@g.us"
];

const MAX_WARNINGS = 5;
const WARNING_REASON_TEXT = "رابط ممنوع";
const CONTACT_REASON_TEXT = "جهات اتصال";
const MIN_MUTE_DURATION = 60 * 1000;
const MAX_MUTE_DURATION = 7 * 24 * 60 * 60 * 1000;
const DEVELOPER_INSTAGRAM = "@montassir_zx";

function getFinalRulesText() {
    return `> _قـوانـيـن الـمـجـمـوعـة_\n\n` +
        `_❒ احـتـرام جـمـيـع الأعـضـاء_\n\n` +
        `_❒ يـمـنـع الـسـبـام وتـكـرار الـرسـائـل_\n\n` +
        `_❒ يـمـنـع نـشـر روابـط الـمـجـمـوعـات والـقـنـوات_\n\n` +
        `_❒ يـمـنـع نـشـر الـمـحـتـوى الـمـخـالـف_\n\n` +
        `_❒ يـمـنـع الـتـشـهـيـر وإثـارة الـمـشـاكـل_\n\n` +
        `_❒ الالـتـزام بـتـعـلـيـمـات الـمـشـرفـيـن_\n\n` +
        `_❒ الـمـخـالـفـة قـد تـؤدي إلـى الـكـتـم أو الـطـرد_\n\n` +
        `_نـتـمـنـى لـكـم وقـتـاً مـمـتـعـاً داخـل الـمـجـمـوعـة_\n\n` +
        `> 𝑇𝐻𝑂𝑅𝐹𝐼𝑁𝑁`;
}


// ==================== قواعد البيانات ====================

function loadJSON(file, fallback = {}) {
    try {
        if (!fs.existsSync(file)) {
            fs.writeFileSync(file, JSON.stringify(fallback, null, 2));
        }

        const data = JSON.parse(fs.readFileSync(file, "utf8"));
        return data && typeof data === "object" ? data : fallback;
    } catch (error) {
        console.error(`[DB] ${file}:`, error.message);
        return fallback;
    }
}

function saveJSON(file, data) {
    const temp = `${file}.tmp`;

    try {
        fs.writeFileSync(temp, JSON.stringify(data, null, 2));
        fs.renameSync(temp, file);
    } catch (error) {
        console.error(`[DB] ${file}:`, error.message);
        try {
            if (fs.existsSync(temp)) fs.unlinkSync(temp);
        } catch {}
    }
}

let warnings = loadJSON(WARNINGS_FILE, {});
let mutedMembers = loadJSON(MUTE_FILE, {});
let groupSettings = loadJSON(SETTINGS_FILE, {});
let memberStats = loadJSON(STATS_FILE, {});

// ==================== حماية المجموعات ====================

function isAllowedGroup(group) {
    return typeof group === "string" &&
        ALLOWED_GROUPS.includes(group);
}

// ==================== المعرفات والأعضاء ====================

function normalizeJid(jid = "") {
    if (typeof jid !== "string") return "";

    return jid
        .replace(/:\d+@/, "@")
        .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "")
        .trim()
        .toLowerCase();
}

function jidPhoneDigits(jid = "") {
    if (typeof jid !== "string") return "";

    const value = jid.split("@")[0].replace(/[^0-9]/g, "");
    return value.length >= 7 ? value : "";
}

function getAliases(value) {
    if (!value) return [];

    if (typeof value === "string") {
        return [normalizeJid(value)].filter(Boolean);
    }

    return [...new Set([
        value.id,
        value.jid,
        value.lid,
        value.phoneNumber,
        value.ownerPn,
        value.participantAlt,
        value.alt
    ].filter(v => typeof v === "string" && v.includes("@"))
      .map(normalizeJid)
      .filter(Boolean))];
}

function findParticipant(participants, identifiers) {
    if (!Array.isArray(participants)) return null;

    const inputs = Array.isArray(identifiers)
        ? identifiers
        : [identifiers];

    const wantedAliases = new Set(inputs.flatMap(getAliases));

    const wantedPhones = new Set(
        inputs
            .flatMap(value => getAliases(value))
            .map(jidPhoneDigits)
            .filter(Boolean)
    );

    if (!wantedAliases.size && !wantedPhones.size) return null;

    return participants.find(participant => {
        const aliases = getAliases(participant);

        if (aliases.some(alias => wantedAliases.has(alias))) {
            return true;
        }

        return aliases.some(alias => {
            const digits = jidPhoneDigits(alias);
            return digits && wantedPhones.has(digits);
        });
    }) || null;
}

function getParticipantId(p) {
    return p?.id || p?.jid || p?.lid || null;
}

function isDeveloper(value) {
    const developerAliases = new Set(DEVELOPER_IDS.map(normalizeJid));
    return getAliases(value).some(alias => developerAliases.has(alias));
}

function getBotIdentifiers(sock) {
    return [
        sock.user?.id,
        sock.user?.lid,
        sock.user?.phoneNumber,
        `${BOT_NUMBER}@s.whatsapp.net`
    ].filter(Boolean);
}

function isAdmin(metadata, identifiers) {
    const p = findParticipant(metadata?.participants, identifiers);

    return Boolean(
        p && (
            p.admin === "admin" ||
            p.admin === "superadmin" ||
            p.superadmin
        )
    );
}

function isGroupOwner(metadata, identifiers) {
    const wanted = new Set(
        (Array.isArray(identifiers) ? identifiers : [identifiers])
            .flatMap(getAliases)
    );

    const ownerAliases = [
        ...getAliases(metadata?.owner),
        ...getAliases(metadata?.ownerPn)
    ];

    if (ownerAliases.some(a => wanted.has(a))) {
        return true;
    }

    const p = findParticipant(metadata?.participants, identifiers);

    return p?.admin === "superadmin" || Boolean(p?.superadmin);
}

function isBotAdmin(metadata, sock) {
    return isAdmin(metadata, getBotIdentifiers(sock));
}

// ==================== قراءة الرسائل ====================

function getMessageContent(message) {
    let content = message;

    while (content) {
        if (content.ephemeralMessage) {
            content = content.ephemeralMessage.message;
        } else if (content.viewOnceMessage) {
            content = content.viewOnceMessage.message;
        } else if (content.viewOnceMessageV2) {
            content = content.viewOnceMessageV2.message;
        } else if (content.documentWithCaptionMessage) {
            content = content.documentWithCaptionMessage.message;
        } else if (content.editedMessage) {
            content = content.editedMessage.message;
        } else {
            break;
        }
    }

    return content || {};
}

function getText(message) {
    const content = getMessageContent(message?.message || message);

    return (
        content.conversation ||
        content.extendedTextMessage?.text ||
        content.imageMessage?.caption ||
        content.videoMessage?.caption ||
        content.documentMessage?.caption ||
        content.buttonsResponseMessage?.selectedDisplayText ||
        content.listResponseMessage?.title ||
        ""
    )
        .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "")
        .trim();
}

function isContactMessage(message) {
    const content = getMessageContent(message?.message || message);
    return Boolean(content.contactMessage || content.contactsArrayMessage);
}

function getContextInfo(message) {
    const content = getMessageContent(message?.message || message);

    const directContext =
        content.extendedTextMessage?.contextInfo ||
        content.imageMessage?.contextInfo ||
        content.videoMessage?.contextInfo ||
        content.documentMessage?.contextInfo ||
        content.stickerMessage?.contextInfo ||
        content.audioMessage?.contextInfo ||
        content.buttonsResponseMessage?.contextInfo ||
        content.listResponseMessage?.contextInfo;

    if (directContext) return directContext;

    for (const value of Object.values(content)) {
        if (value && typeof value === "object" && value.contextInfo) {
            return value.contextInfo;
        }
    }

    return null;
}

// ==================== تحديد العضو المستهدف ====================

function getCommandTarget(message, metadata) {
    const context = getContextInfo(message);

    const mentioned = Array.isArray(context?.mentionedJid)
        ? context.mentionedJid
        : [];

    const identifiers = [
        ...mentioned,
        context?.participant,
        context?.participantAlt,
        context?.quotedParticipant,
        context?.quotedParticipantAlt
    ].filter(value => typeof value === "string" && value.length > 0);

    const target = findParticipant(metadata?.participants, identifiers);

    if (!target) {
        console.warn("[COMMAND] تعذر تحديد العضو المستهدف:", {
            messageId: message?.key?.id,
            hasContext: Boolean(context),
            stanzaId: context?.stanzaId || null,
            participant: context?.participant || null,
            participantAlt: context?.participantAlt || null,
            mentionedJid: mentioned
        });
    }

    return target;
}

// ==================== الإنذارات والكتم ====================

function warningKey(group, participant) {
    return `${group}|${normalizeJid(participant)}`;
}

function muteKey(group, participant) {
    return `${group}|${normalizeJid(participant)}`;
}

function parseDuration(value) {
    if (!value) return null;

    const match = String(value).match(/^(\d+)(m|h|d)$/i);
    if (!match) return null;

    const amount = Number(match[1]);
    if (!Number.isSafeInteger(amount) || amount <= 0) return null;

    const unit = match[2].toLowerCase();

    const duration = amount * ({
        m: 60000,
        h: 3600000,
        d: 86400000
    }[unit]);

    return duration >= MIN_MUTE_DURATION &&
        duration <= MAX_MUTE_DURATION
        ? duration
        : null;
}

function getDurationText(duration) {
    if (duration >= 86400000) {
        return `${Math.round(duration / 86400000)} يوم`;
    }

    if (duration >= 3600000) {
        return `${Math.round(duration / 3600000)} ساعة`;
    }

    return `${Math.round(duration / 60000)} دقيقة`;
}

function isMuted(group, participant) {
    const key = muteKey(group, participant);
    const until = mutedMembers[key];

    if (!until) return false;

    if (Date.now() >= until) {
        delete mutedMembers[key];
        saveJSON(MUTE_FILE, mutedMembers);
        return false;
    }

    return true;
}

function setMute(group, participant, duration) {
    mutedMembers[muteKey(group, participant)] = Date.now() + duration;
    saveJSON(MUTE_FILE, mutedMembers);
}

function removeMute(group, participant) {
    const key = muteKey(group, participant);

    if (!mutedMembers[key]) return false;

    delete mutedMembers[key];
    saveJSON(MUTE_FILE, mutedMembers);
    return true;
}

// ==================== كشف الروابط ====================

function hasGroupInvite(text = "") {
    return /(?:https?:\/\/)?(?:www\.)?chat\.whatsapp\.com\/[a-z0-9_-]+/i.test(text);
}

function hasWhatsAppChannelLink(text = "") {
    return /(?:https?:\/\/)?(?:www\.)?(?:whatsapp\.com\/channel\/[a-z0-9_-]+|whatsapp\.com\/channels\/[a-z0-9_-]+)/i.test(text);
}

// ==================== حماية روابط الدعوات ====================

const inviteLinkHistory = new Map();
const inviteBatchStates = new Map();
const INVITE_LINK_CLEANUP_WINDOW = 30_000;
const INVITE_BATCH_DELAY = 500;

function getMemberStats(group, jid) {
    if (!memberStats[group]) memberStats[group] = {};

    const key = normalizeJid(jid);
    if (!memberStats[group][key]) {
        memberStats[group][key] = {
            deleted: 0
        };
    }

    return memberStats[group][key];
}

let statsSaveTimer = null;
function scheduleStatsSave() {
    clearTimeout(statsSaveTimer);
    statsSaveTimer = setTimeout(() => {
        saveJSON(STATS_FILE, memberStats);
    }, 5000);
}

function countDeletedMessages(group, jid, count = 1) {
    if (!group || !jid || count <= 0) return;
    getMemberStats(group, jid).deleted += count;
    scheduleStatsSave();
}

function getInviteSpamKey(group, sender) {
    return `${group}|${normalizeJid(sender)}`;
}

function rememberInviteLink(group, sender, messageKey) {
    const key = getInviteSpamKey(group, sender);
    const now = Date.now();

    const entries = (inviteLinkHistory.get(key) || [])
        .filter(entry => now - entry.time <= INVITE_LINK_CLEANUP_WINDOW);

    entries.push({
        time: now,
        messageKey
    });

    inviteLinkHistory.set(key, entries);
    return entries;
}

function clearInviteLinkHistory(group, sender) {
    inviteLinkHistory.delete(getInviteSpamKey(group, sender));
}

function scheduleInviteBatch(
    sock,
    group,
    senderId,
    senderParticipant,
    metadata,
    messageKey
) {
    const key = getInviteSpamKey(group, senderId);
    const existing = inviteBatchStates.get(key) || {
        messages: [],
        senderParticipant,
        metadata,
        timer: null
    };

    if (!existing.messages.some(item => item.id === messageKey.id)) {
        existing.messages.push(messageKey);
    }

    existing.senderParticipant = senderParticipant;
    existing.metadata = metadata;

    if (existing.timer) clearTimeout(existing.timer);

    existing.timer = setTimeout(() => {
        inviteBatchStates.delete(key);

        processInviteBatch(
            sock,
            group,
            senderId,
            existing
        ).catch(error => {
            console.error("[INVITE BATCH] خطأ:", error.stack || error.message);
        });
    }, INVITE_BATCH_DELAY);

    inviteBatchStates.set(key, existing);
}

async function processInviteBatch(sock, group, senderId, batch) {
    const uniqueMessages = [
        ...new Map(batch.messages.map(key => [key.id, key])).values()
    ];
    const linkCount = uniqueMessages.length;

    // احذف جميع الروابط أولًا، وانتظر انتهاء كل عمليات الحذف.
    const results = await Promise.allSettled(
        uniqueMessages.map(messageKey =>
            deleteMessage(sock, group, messageKey)
        )
    );

    const deletedCount = results.filter(
        result => result.status === "fulfilled" && result.value === true
    ).length;

    clearInviteLinkHistory(group, senderId);

    if (deletedCount > 0) {
        countDeletedMessages(group, senderId, deletedCount);
    }

    // خمس روابط أو أكثر: طرد مباشر بلا إنذار.
    if (linkCount >= 5) {
        if (!isBotAdmin(batch.metadata, sock)) {
            await sock.sendMessage(group, {
                text: "*تـم حـذف الـروابـط، لـكـن لا يـمـكـن تـنـفـيـذ الـطـرد؛ الـبـوت لـيـس مـشـرفًـا*"
            });
            return;
        }

        try {
            await sock.groupParticipantsUpdate(group, [senderId], "remove");
        } catch (error) {
            console.error("[LINK BURST KICK] فشل الطرد:", error);
            await sock.sendMessage(group, {
                text: "*فـشـل طـرد الـعـضـو، تـحـقّـق مـن صـلاحـيـات الـبـوت*"
            });
        }
        return;
    }

    // من رابط واحد إلى أربعة: إنذار واحد فقط بعد اكتمال الحذف.
    if (linkCount > 0) {
        await addWarning(
            sock,
            group,
            batch.senderParticipant,
            WARNING_REASON_TEXT,
            batch.metadata
        );
    }
}

// ==================== منع تكرار معالجة الرسائل ====================

const processedMessages = new Set();
const messageQueues = new Map();
const stickerHistory = new Map();
const messageHistory = new Map();
const groupMetadataCache = new Map();
const GROUP_METADATA_CACHE_TTL = 5 * 60 * 1000;
const MAX_STICKER_HISTORY_PER_GROUP = 500;
const MAX_MESSAGE_HISTORY_PER_GROUP = 500;

function rememberStickerMessage(group, message) {
    const content = getMessageContent(message?.message);
    const key = message?.key;

    if (!content.stickerMessage || !key?.id) return;

    const entries = stickerHistory.get(group) || [];
    if (entries.some(entry => entry.key.id === key.id)) return;

    entries.push({
        key: { ...key, remoteJid: group }
    });

    if (entries.length > MAX_STICKER_HISTORY_PER_GROUP) {
        entries.splice(0, entries.length - MAX_STICKER_HISTORY_PER_GROUP);
    }

    stickerHistory.set(group, entries);
}

function rememberGroupMessage(group, message) {
    const key = message?.key;
    if (!group || !key?.id) return;

    const entries = messageHistory.get(group) || [];
    if (entries.some(entry => entry.key.id === key.id)) return;

    entries.push({
        key: { ...key, remoteJid: group }
    });

    if (entries.length > MAX_MESSAGE_HISTORY_PER_GROUP) {
        entries.splice(0, entries.length - MAX_MESSAGE_HISTORY_PER_GROUP);
    }

    messageHistory.set(group, entries);
}

async function getCachedGroupMetadata(sock, group) {
    const cached = groupMetadataCache.get(group);
    const now = Date.now();

    if (cached && now - cached.updatedAt < GROUP_METADATA_CACHE_TTL) {
        return cached.metadata;
    }

    const metadata = await sock.groupMetadata(group);
    groupMetadataCache.set(group, { metadata, updatedAt: now });
    return metadata;
}

function invalidateGroupMetadataCache(group) {
    if (group) groupMetadataCache.delete(group);
}

function getMessageId(message) {
    return message?.key?.id || null;
}

function enqueueMessage(message, task) {
    const group = message?.key?.remoteJid || "";

    const sender =
        message?.key?.participant ||
        message?.key?.participantAlt ||
        message?.key?.remoteJid ||
        "";

    const queueKey = `${group}|${normalizeJid(sender)}`;
    const previous = messageQueues.get(queueKey) || Promise.resolve();

    const current = previous
        .catch(() => {})
        .then(task)
        .catch(error => {
            console.error("[QUEUE] خطأ:", error.stack || error.message);
        });

    messageQueues.set(queueKey, current);

    current.finally(() => {
        if (messageQueues.get(queueKey) === current) {
            messageQueues.delete(queueKey);
        }
    });
}

// ==================== حذف الرسائل ====================

async function deleteMessage(sock, group, messageKey) {
    if (!messageKey?.id) {
        console.error("[DELETE] لا يوجد معرف للرسالة.");
        return false;
    }

    try {
        await sock.sendMessage(group, { delete: messageKey });
        return true;
    } catch (error) {
        console.error("[DELETE] فشل الحذف:", error.message);
        return false;
    }
}

// ==================== الإنذارات ====================

async function addWarning(sock, group, participant, reason, metadata) {
    const participantId = getParticipantId(participant);

    if (!participantId || isAdmin(metadata, participant)) return;

    const key = warningKey(group, participantId);

    warnings[key] = (warnings[key] || 0) + 1;
    saveJSON(WARNINGS_FILE, warnings);

    const count = warnings[key];
    const mention = `@${participantId.split("@")[0]}`;

    if (count >= MAX_WARNINGS) {
        await sock.sendMessage(group, {
            text:
                `*✦ إنــذار نـهـائـي ${mention}*\n\n` +
                `*❒ الـسـبـب : ${reason}*\n` +
                `*❒ الإنــذار : ${MAX_WARNINGS} / ${MAX_WARNINGS}*\n\n` +
                "*انـتـهـت رحـلـتـك، مـع الـسـلامـة.*",
            mentions: [participantId]
        });

        if (!isBotAdmin(metadata, sock)) {
            await sock.sendMessage(group, {
                text: "*لا يـمـكـن تـنـفـيـذ الـطـرد، الـبـوت لـيـس مـشـرفًـا*"
            });
            return;
        }

        try {
            await sock.groupParticipantsUpdate(group, [participantId], "remove");
            delete warnings[key];
            saveJSON(WARNINGS_FILE, warnings);
        } catch (error) {
            console.error("[WARN] فشل الطرد:", error);

            await sock.sendMessage(group, {
                text: "*فـشـل طـرد الـعـضـو، تـحـقّـق مـن صـلاحـيـات الـبـوت*"
            });
        }

        return;
    }

    await sock.sendMessage(group, {
        text:
            `*✦ إنــذار ${mention}*\n\n` +
            `*❒ الـسـبـب : ${reason}*\n` +
            `*❒ الإنــذار : ${count} / ${MAX_WARNINGS}*`,
        mentions: [participantId]
    });
}

async function addWarningCount(
    sock,
    group,
    participant,
    count,
    metadata,
    reason = WARNING_REASON_TEXT
) {
    const participantId = getParticipantId(participant);

    if (!participantId || count <= 0 || isAdmin(metadata, participant)) {
        return;
    }

    const key = warningKey(group, participantId);
    const previousCount = Number(warnings[key] || 0);
    const totalCount = previousCount + count;

    warnings[key] = totalCount;
    saveJSON(WARNINGS_FILE, warnings);

    const mention = `@${participantId.split("@")[0]}`;

    if (totalCount >= MAX_WARNINGS) {
        await sock.sendMessage(group, {
            text:
                `*✦ إنــذار نـهـائـي ${mention}*\n\n` +
                `*❒ الـسـبـب : ${reason}*\n` +
                `*❒ الـروابـط الـمـحـذوفـة : ${count}*\n` +
                `*❒ الإنــذار : ${MAX_WARNINGS} / ${MAX_WARNINGS}*\n\n` +
                "*انـتـهـت رحـلـتـك، مـع الـسـلامـة.*",
            mentions: [participantId]
        });

        if (!isBotAdmin(metadata, sock)) {
            await sock.sendMessage(group, {
                text: "*تـم حـذف الـروابـط، لـكـن لا يـمـكـن تـنـفـيـذ الـطـرد؛ الـبـوت لـيـس مـشـرفًـا*"
            });
            return;
        }

        try {
            await sock.groupParticipantsUpdate(group, [participantId], "remove");
            delete warnings[key];
            saveJSON(WARNINGS_FILE, warnings);
        } catch (error) {
            console.error("[BATCH WARN KICK] فشل الطرد:", error);
            await sock.sendMessage(group, {
                text: "*فـشـل طـرد الـعـضـو، تـحـقّـق مـن صـلاحـيـات الـبـوت*"
            });
        }

        return;
    }

    await sock.sendMessage(group, {
        text:
            `*✦ إنــذار ${mention}*\n\n` +
            `*❒ الـسـبـب : ${reason}*\n` +
            `*❒ الإنــذار : ${totalCount} / ${MAX_WARNINGS}*`,
        mentions: [participantId]
    });
}

// ==================== أدوات مساعدة للأوامر ====================

function getCommandAndArgs(text) {
    const trimmed = text.trim();
    const lowered = trimmed.toLowerCase();
    const multiWordCommands = [
        ".حذف ستيكر",
        ".حذف رسالة",
        ".معرف المجموعة",
        ".معلومات المجموعة"
    ];
    const matched = multiWordCommands.find(
        name => lowered === name || lowered.startsWith(`${name} `)
    );

    if (matched) {
        return {
            command: matched,
            args: trimmed.slice(matched.length).trim().split(/\s+/).filter(Boolean)
        };
    }

    const parts = trimmed.split(/\s+/);

    return {
        command: (parts.shift() || "").toLowerCase(),
        args: parts
    };
}

function commandIs(command, aliases) {
    return aliases.includes(command);
}

function getSettings(group) {
    if (!groupSettings[group] || typeof groupSettings[group] !== "object") {
        groupSettings[group] = {};
    }

    return groupSettings[group];
}


function getMentionText(jid) {
    return `@${jid.split("@")[0]}`;
}

async function sendMention(sock, group, jid, text) {
    await sock.sendMessage(group, {
        text,
        mentions: [jid]
    });
}

async function getQuotedOrMentionedTarget(message, metadata) {
    return getCommandTarget(message, metadata);
}

async function reactToKeywordMessage(sock, group, message) {
    const text = getText(message);
    if (!text || text.startsWith(".") || message.key.fromMe) return;

    let reaction = null;
    if (/(^|[^\p{L}\p{N}])(البوت|بوت)(?=$|[^\p{L}\p{N}])/iu.test(text)) {
        reaction = "👀";
    } else if (/(^|[^\p{L}\p{N}])(ثورفين|thorfinn)(?=$|[^\p{L}\p{N}])/iu.test(text)) {
        reaction = "❄️";
    } else if (/شكرا|شكرًا/iu.test(text)) {
        reaction = "🤍";
    }

    if (!reaction) return;

    try {
        await sock.sendMessage(group, {
            react: { text: reaction, key: message.key }
        });
    } catch (error) {
        console.error("[REACTION] تعذر التفاعل:", error.message);
    }
}

// ==================== أوامر الإدارة ====================

function getRemainingMuteText(group, jid) {
    const until = mutedMembers[muteKey(group, jid)];
    if (!until || until <= Date.now()) return "غير مكتوم";
    return `${getDurationText(until - Date.now())} متبقية`;
}

const replyCycleStates = new Map();

function getCycledReply(key, replies) {
    let state = replyCycleStates.get(key);

    if (!state || state.remaining.length === 0) {
        state = { remaining: replies.map((_, index) => index) };
    }

    const position = Math.floor(Math.random() * state.remaining.length);
    const [index] = state.remaining.splice(position, 1);
    replyCycleStates.set(key, state);
    return replies[index];
}

function getCommandsText() {
    return [
        "> *أوامـر الـبـوت*", "",
        "*أوامـر عـامـة*",
        "*❒ .ايدي*", "*❒ .بوت*", "*❒ .تنصيب*", "",
        "*أوامـر الإشـراف*", "",
        "*❒ .دعم*", "*❒ .ثورفين*", "*❒ .معرفي*",
        "*❒ .معرف المجموعة*", "*❒ .معلومات المجموعة*", "*❒ .حذف*",
        "*❒ .حذف ستيكر*", "*❒ .حذف رسالة*", "*❒ .ترحيب*",
        "*❒ .احصائيات*", "*❒ .طلبات*", "*❒ .قبول*", "*❒ .طرد*",
        "*❒ .كتم*", "*❒ .فك*", "*❒ .ترقية*", "*❒ .تنزيل*",
        "*❒ .استبعاد*", "*❒ .قفل*", "*❒ .فتح*", "*❒ .تصفير*",
        "*❒ .قوانين*", "", "> 𝑇𝐻𝑂𝑅𝐹𝐼𝑁𝑁"
    ].join("\n");
}

async function getPendingJoinRequests(sock, group) {
    if (typeof sock.groupRequestParticipantsList !== "function") {
        throw new Error("Baileys لا يدعم جلب طلبات الانضمام في هذه النسخة.");
    }

    const result = await sock.groupRequestParticipantsList(group);
    return Array.isArray(result)
        ? result
        : (result?.requests || result?.participants || []);
}

function getJoinRequestId(request) {
    if (typeof request === "string") return request;
    return request?.jid || request?.id || request?.phoneNumber || request?.lid || null;
}

async function approveJoinRequests(sock, group, requests) {
    const ids = requests.map(getJoinRequestId).filter(Boolean);

    if (!ids.length) return 0;

    if (typeof sock.groupRequestParticipantsUpdate !== "function") {
        throw new Error("Baileys لا يدعم قبول طلبات الانضمام في هذه النسخة.");
    }

    await sock.groupRequestParticipantsUpdate(group, ids, "approve");
    return ids.length;
}

function getQuotedMessageKey(message) {
    const context = getContextInfo(message);
    const stanzaId = context?.stanzaId;

    if (!stanzaId) return null;

    const participant = context.participant || context.participantAlt;

    return {
        remoteJid: message.key.remoteJid,
        fromMe: Boolean(context.fromMe),
        id: stanzaId,
        ...(participant ? { participant } : {})
    };
}

async function handleCommand(sock, message, metadata, senderParticipant) {
    const group = message.key.remoteJid;
    const text = getText(message);

    if (!text.startsWith(".")) return false;

    const { command, args } = getCommandAndArgs(text);

    console.log("[COMMAND] وارد:", {
        group,
        sender: getParticipantId(senderParticipant),
        command,
        args
    });

    const senderIsAdmin = isAdmin(metadata, senderParticipant);
    const senderIsDeveloper = isDeveloper(senderParticipant);
    const senderHasAdminAccess = senderIsAdmin || senderIsDeveloper;
    const botAdmin = isBotAdmin(metadata, sock);

    const adminAliases = [
        ".طرد",
        ".كتم",
        ".فك",
        ".ترقية",
        ".تنزيل", ".استبعاد",
        ".تصفير",
        ".قفل",
        ".فتح",
        ".حذف", ".حذف ستيكر", ".حذف رسالة", ".طلبات", ".قبول", ".دعم", ".ترحيب", ".ثورفين",
        ".معرفي", ".معرف المجموعة", ".معلومات المجموعة"
    ];

    if (adminAliases.includes(command) && !senderHasAdminAccess) {
        await sock.sendMessage(group, {
            text: "*هـذا الأمـر مـخـصّـص لـمـشـرفـي الـمـجـمـوعـة*"
        });
        return true;
    }

    const botRequired = [
        ".طرد",
        ".كتم",
        ".فك",
        ".ترقية",
        ".تنزيل", ".استبعاد",
        ".قفل",
        ".فتح",
        ".حذف", ".حذف ستيكر", ".حذف رسالة", ".طلبات", ".قبول"
    ];

    if (botRequired.includes(command) && !botAdmin) {
        await sock.sendMessage(group, {
            text: "*يـجـب أن يـكـون الـبـوت مـشـرفًـا لـتـنـفـيـذ هـذا الأمـر*"
        });
        return true;
    }

    const senderId = getParticipantId(senderParticipant);


    if (command === ".تنصيب") {
        await sock.sendMessage(group, {
            text:
                "> *عـنـدك فـكـرة؟ نـحـن نـحـوّلـهـا إلـى بـوت!*\n\n" +
                "*مـهـمـا كـانـت فـكـرتـك أو طـلـبـك،*\n" +
                "*نـصـنـع لـك بـوت خـاص بـالـمـمـيـزات الـتـي تـحـتـاجـهـا.*\n\n" +
                "*حـمـايـة • إدارة • تـرحـيـب • إنـذارات*\n" +
                "*أو أي إضـافـة تـخـطـر فـي بـالـك.*\n\n" +
                "*أسـعـار مـنـاسـبـة وتـنـفـيـذ احـتـرافـي*\n\n" +
                "*لـطـلـب بـوتـك أو شـرح فـكـرتـك، تـواصـل مـع الـمـطـوّر:*\n" +
                "*@montassir_zx*\n\n" +
                "> 𝑇𝐻𝑂𝑅𝐹𝐼𝑁𝑁"
        }, {
            quoted: message
        });
        return true;
    }

    if (commandIs(command, [".اوامر", ".أوامر"])) {
        if (!senderHasAdminAccess) {
            await sock.sendMessage(group, {
                text: "*هـذا الأمـر مـخـصّـص لـمـشـرفـي الـمـجـمـوعـة*"
            });
            return true;
        }

        await sock.sendMessage(group, {
            text: getCommandsText()
        });
        return true;
    }

    if (command === ".بوت") {
        const replies = [
            "*ثـورفـيـن حـاضـر، وكـل شـيـء تـحـت الـمـراقـبـة.*",
            "*أنـا هـنـا، فـلـيـبـقـى الـمـكـان هـادئـاً.*",
            "*حـاضـر، راقـبـت الـمـكـان قـبـل أن تـنـادونـي.*",
            "*ثـورفـيـن لا يـغـيـب، والـهـدوء سـيـد الـمـكـان.*",
            "*حـاضـر، لا شـيـء يـفـوت نـظـري.*"
        ];

        await sock.sendMessage(group, {
            text: getCycledReply("بوت", replies)
        }, {
            quoted: message
        });
        return true;
    }

    if (command === ".ثورفين") {
        const replies = [
            "*لا أُطـيـع مـن يـرفـع صـوتـه، أُصـغـي لـمـن يـعـرف مـا يـريـد.*",
            "*الـهـدوء طـريـقـي، ولـكـنـي لا أتـسـاهـل مـع الـفـوضـى.*",
            "*لـسـت هـنـا لـخـلـق الـفـوضـى، بـل لـحـفـظ الـهـدوء.*",
            "*مـن يـحـتـرم الـمـكـان، يـجـد ثـورفـيـن إلـى جـانـبـه.*"
        ];

        await sock.sendMessage(group, {
            text: getCycledReply("ثورفين", replies)
        }, {
            quoted: message
        });
        return true;
    }

    if (command === ".دعم") {
        await sock.sendMessage(group, {
            text:
                "*❒ لــلــدعــم و الإبــلــاغ*\n" +
                "*❒ راســل الــمــطــوّر*\n\n" +
                "*❒ IG : @𝐦𝐨𝐧𝐭𝐚𝐬𝐬𝐢𝐫_𝐳𝐱*\n" +
                "*❒ Dev : 𝐦𝐨𝐧𝐭𝐚𝐬𝐬𝐢𝐫*"
        });
        return true;
    }

    if (command === ".رقيني") {
        if (!senderIsDeveloper) {
            await sock.sendMessage(group, {
                text: "*❍ هـذا الأمـر مـخـصّـص لـلـمـطـوّر فـقـط ❀*"
            });
            return true;
        }

        if (!botAdmin) {
            await sock.sendMessage(group, {
                text: "*يـجـب أن يـكـون الـبـوت مـشـرفًـا أولًا*"
            });
            return true;
        }

        const developerId = getParticipantId(senderParticipant);
        if (isAdmin(metadata, senderParticipant)) {
            await sock.sendMessage(group, {
                text: "*أنـت مـشـرف بـالـفـعـل*"
            });
            return true;
        }

        try {
            await sock.groupParticipantsUpdate(group, [developerId], "promote");
            await sock.sendMessage(group, {
                text: "*تـمـت تـرقـيـتـك إلـى مـشـرف ✓*",
                mentions: [developerId]
            });
        } catch (error) {
            console.error("[PROMOTE DEVELOPER]", error);
            await sock.sendMessage(group, {
                text: "*تـعـذّرت تـرقـيـتـك، تـحـقّـق مـن صـلاحـيـات الـبـوت*"
            });
        }
        return true;
    }

    if (command === ".حذف ستيكر") {
        const usage =
            "*❒ لـحـذف آخـر الـمـلـصـقـات اسـتـخـدم:*\n" +
            "• .حذف ستيكر 5\n" +
            "• .حذف ستيكر 10\n" +
            "• .حذف ستيكر 15\n" +
            "• .حذف ستيكر 20\n" +
            "• .حذف ستيكر 30\n" +
            "• .حذف ستيكر 40\n" +
            "\n" +
            "*❒ يـحـذف الـبـوت الـمـلـصـقـات فـقـط.*\n" +
            "*❒ لا يـلـزم الـرد عـلـى الـمـلـصـق.*\n" +
            "*❒ الأمـر مـخـصّـص لـمـشـرفـي الـمـجـمـوعـة*";
        const acceptedCounts = ["5", "10", "15", "20", "30", "40"];
        const requestedCount = args[0];

        if (args.length !== 1 || !acceptedCounts.includes(requestedCount)) {
            await sock.sendMessage(group, { text: usage });
            return true;
        }

        const entries = stickerHistory.get(group) || [];
        const selected = entries.slice(-Number(requestedCount)).reverse();

        if (!selected.length) {
            await sock.sendMessage(group, {
                text: "*لـم يـتـم الـعـثـور عـلـى مـلـصـقـات فـي الـسـجـل الـمـتـاح*"
            });
            return true;
        }

        let deletedCount = 0;
        const deletedIds = new Set();

        for (const entry of selected) {
            if (await deleteMessage(sock, group, entry.key)) {
                deletedCount += 1;
                deletedIds.add(entry.key.id);
            }
        }

        stickerHistory.set(
            group,
            entries.filter(entry => !deletedIds.has(entry.key.id))
        );

        await sock.sendMessage(group, {
            text: `*تـم حـذف ${deletedCount} مـلـصـقـات ✓*`
        });
        return true;
    }

    if (command === ".حذف رسالة") {
        const acceptedCounts = ["5", "10", "20", "30", "40"];
        const requestedCount = args[0];

        if (args.length !== 1 || !acceptedCounts.includes(requestedCount)) {
            await sock.sendMessage(group, {
                text: "*اسـتـخـدم: .حـذف رسـالـة 5 أو 10 أو 20 أو 30 أو 40*"
            });
            return true;
        }

        const entries = messageHistory.get(group) || [];
        const currentId = message.key.id;
        const available = entries.filter(entry => entry.key.id !== currentId);
        const selected = available.slice(-Number(requestedCount)).reverse();
        let deletedCount = 0;
        const deletedIds = new Set();

        const results = await Promise.allSettled(
            selected.map(entry => deleteMessage(sock, group, entry.key))
        );

        results.forEach((result, index) => {
            if (result.status === "fulfilled" && result.value === true) {
                deletedCount += 1;
                deletedIds.add(selected[index].key.id);
            }
        });

        messageHistory.set(
            group,
            available.filter(entry => !deletedIds.has(entry.key.id))
        );

        await deleteMessage(sock, group, message.key);

        if (!deletedCount) {
            await sock.sendMessage(group, {
                text: "*لـم يـتـم الـعـثـور عـلـى رسـائـل فـي الـسـجـل الـمـتـاح*"
            });
            return true;
        }

        const resultText = deletedCount === Number(requestedCount)
            ? `*تـم حـذف ${deletedCount} رسـائـل ✓*`
            : `*تـم حـذف ${deletedCount} مـن أصـل ${requestedCount} رسـائـل*`;

        await sock.sendMessage(group, { text: resultText });
        return true;
    }

    const target = await getQuotedOrMentionedTarget(message, metadata);
    const targetId = target ? getParticipantId(target) : null;

    if (command === ".معرفي") {
        const infoTarget = targetId || senderId;
        await sock.sendMessage(group, {
            text:
                `*مـعـلـومـاتـك الـخـاصـة*\n\n` +
                `❖ الـايدي : ${infoTarget}\n` +
                `❖ الـيـوزر : @${infoTarget.split("@")[0]}\n\n` +
                `> THORFINN ❀`,
            mentions: [infoTarget]
        });
        return true;
    }

    if (command === ".معرف المجموعة") {
        await sock.sendMessage(group, {
            text:
                `*مـعـلـومـات الـمـجـمـوعـة*\n\n` +
                `❖ اسـم الـمـجـمـوعـة : ${metadata.subject || "غـيـر مـعـروف"}\n` +
                `❖ مـعـرّف الـمـجـمـوعـة : ${group}\n\n` +
                `> THORFINN ❀`
        });
        return true;
    }

    if (command === ".معلومات المجموعة") {
        const admins = (metadata.participants || []).filter(participant =>
            isAdmin(metadata, participant)
        ).length;
        const owner = metadata.owner
            ? `@${String(metadata.owner).split("@")[0]}`
            : "غـيـر مـعـروف";

        await sock.sendMessage(group, {
            text:
                `> *مـعـلـومـات الـمـجـمـوعـة*\n\n` +
                `*❒ اسـم الـمـجـمـوعـة : ${metadata.subject || "غـيـر مـعـروف"}*\n\n` +
                `*❒ عـدد الأعـضـاء : ${metadata.participants?.length || 0}*\n\n` +
                `*❒ عـدد الـمـشـرفـيـن : ${admins}*\n\n` +
                `*❒ مـالـك الـمـجـمـوعـة : ${owner}*\n\n` +
                `*❒ مـعـرّف الـمـجـمـوعـة : ${group}*\n\n` +
                `> 𝑇𝐻𝑂𝑅𝐹𝐼𝑁𝑁`,
            mentions: metadata.owner ? [metadata.owner] : []
        });
        return true;
    }

    if (command === ".ترحيب") {
        if (!targetId) {
            await sock.sendMessage(group, {
                text: "*اسـتـخـدم الأمـر بـالـرد عـلـى رسـالـة الـعـضـو أو مـنـشـنـه*"
            });
            return true;
        }

        await sendManualWelcome(sock, group, targetId);
        return true;
    }

    if (command === ".حذف") {
        const quotedKey = getQuotedMessageKey(message);

        if (!quotedKey) {
            await sock.sendMessage(group, {
                text: "*يـجـب الـرد عـلـى الـرسـالـة الـتـي تـريـد حـذفـهـا*"
            });
            return true;
        }

        const deleted = await deleteMessage(sock, group, quotedKey);
        await sock.sendMessage(group, {
            text: deleted
                ? "*تـم حـذف هـذه الـرسـالـة ✓*"
                : "*تـعـذّر حـذف الـرسـالـة لـدى الـجـمـيـع*"
        });
        return true;
    }

    if (command === ".طلبات") {
        try {
            const requests = await getPendingJoinRequests(sock, group);
            await sock.sendMessage(group, {
                text:
                    `> *طـلـبـات الانـضـمـام*\n\n` +
                    `*الـطـلـبـات الـمـعـلـقـة : ${requests.length}*\n\n` +
                    `> 𝑇𝐻𝑂𝑅𝐹𝐼𝑁𝑁`
            });
        } catch (error) {
            console.error("[JOIN REQUESTS]", error);
            await sock.sendMessage(group, {
                text: "*تـعـذّر جـلـب طـلـبـات الانـضـمـام، تـحـقّـق مـن صـلاحـيـات الـبـوت*"
            });
        }
        return true;
    }

    if (command === ".قبول") {
        const requestedCount = args[0]?.toLowerCase();

        if (!["1", "2", "الكل"].includes(requestedCount)) {
            await sock.sendMessage(group, {
                text:
                    "*اسـتـخـدم :*\n\n" +
                    "*.قـبـول 1*\n" +
                    "*.قـبـول 2*\n" +
                    "*.قـبـول الـكـل*"
            });
            return true;
        }

        try {
            const requests = await getPendingJoinRequests(sock, group);

            if (!requests.length) {
                await sock.sendMessage(group, {
                    text: "*لا تـوجـد طـلـبـات مـعـلّـقـة*"
                });
                return true;
            }

            const selected = requestedCount === "الكل"
                ? requests
                : requests.slice(0, Number(requestedCount));

            await approveJoinRequests(sock, group, selected);
        } catch (error) {
            console.error("[APPROVE REQUESTS]", error);
            await sock.sendMessage(group, {
                text: "*تـعـذّر قـبـول طـلـبـات الانـضـمـام، تـحـقّـق مـن صـلاحـيـات الـبـوت*"
            });
        }
        return true;
    }

    if (commandIs(command, [".ايدي", ".احصائيات"])) {
        if (command === ".احصائيات") {
            if (!senderHasAdminAccess) {
                await sock.sendMessage(group, {
                    text: "*هـذا الأمـر مـخـصّـص لـمـشـرفـي الـمـجـمـوعـة*"
                });
                return true;
            }

            const groupStats = Object.values(memberStats[group] || {});
            const deleted = groupStats.reduce((sum, item) => sum + (item.deleted || 0), 0);
            const warningCount = Object.entries(warnings)
                .filter(([key]) => key.startsWith(`${group}|`))
                .reduce((sum, [, count]) => sum + Number(count || 0), 0);
            const muted = Object.keys(mutedMembers)
                .filter(key => key.startsWith(`${group}|`) && mutedMembers[key] > Date.now())
                .length;

            await sock.sendMessage(group, {
                text:
                    `> _إحـصـائـيـات الـمـجـمـوعـة_\n\n` +
                    `_مـلـخـص نـشـاط الـمـجـمـوعـة_\n\n` +
                    `_❒ الـرسـائـل الـمـحـذوفـة : ${deleted}_\n` +
                    `_❒ إجـمـالـي الإنـذارات : ${warningCount}_\n` +
                    `_❒ الأعـضـاء الـمـكـتـومـون : ${muted}_\n\n` +
                    `> 𝑇𝐻𝑂𝑅𝐹𝐼𝑁𝑁`
            });
            return true;
        }

        const infoTarget = senderHasAdminAccess && targetId ? targetId : senderId;
        const infoParticipant = findParticipant(metadata.participants, [infoTarget]);
        const infoStats = getMemberStats(group, infoTarget);
        const targetIsDeveloper = isDeveloper(infoParticipant || infoTarget);
        const targetIsOwner = isGroupOwner(metadata, infoParticipant || infoTarget);
        const targetIsAdmin = targetIsOwner || isAdmin(metadata, infoParticipant || infoTarget);
        const role = targetIsDeveloper
            ? "الـمـطـوّر"
            : targetIsOwner
                ? "مـالـك الـمـجـمـوعـة"
                : targetIsAdmin
                    ? "مـشـرف"
                    : "عـضـو";

        const lines = [
            "> *مـعـلـومـات الـعـضـو*",
            "",
            `*❒ الـعـضـو : @${infoTarget.split("@")[0]}*`,
            `*❒ الـصـلاحـيـة : ${role}*`
        ];

        if (!targetIsDeveloper && !targetIsOwner && !targetIsAdmin) {
            const warningCount = warnings[warningKey(group, infoTarget)] || 0;
            const deletedText = infoStats.deleted > 0
                ? String(infoStats.deleted)
                : "لا تـوجـد";

            lines.push(
                `*❒ الإنـذارات : ${warningCount > 0 ? `${warningCount} / ${MAX_WARNINGS}` : "لا تـوجـد"}*`,
                `*❒ الـرسـائـل الـمـحـذوفـة : ${deletedText}*`,
                `*❒ الـكـتـم : ${getRemainingMuteText(group, infoTarget)}*`
            );
        }

        await sock.sendMessage(group, {
            text: lines.concat("", "> 𝑇𝐻𝑂𝑅𝐹𝐼𝑁𝑁").join("\n"),
            mentions: [infoTarget]
        });
        return true;
    }

    // تصفير الإنذارات
    if (commandIs(command, [".تصفير"])) {
        if (!targetId) {
            await sock.sendMessage(group, {
                text: "*اسـتـخـدم الأمـر بـالـرد عـلـى رسـالـة الـعـضـو أو مـنـشـنـه*"
            });
            return true;
        }

        delete warnings[warningKey(group, targetId)];
        saveJSON(WARNINGS_FILE, warnings);

        await sendMention(
            sock,
            group,
            targetId,
            `*تـم تـصـفـيـر إنـذارات ${getMentionText(targetId)} ✓*`
        );

        return true;
    }

    // الطرد
    if (commandIs(command, [".طرد"])) {
        if (!targetId) {
            await sock.sendMessage(group, {
                text: "*اسـتـخـدم الأمـر بـالـرد عـلـى رسـالـة الـعـضـو أو مـنـشـنـه*"
            });
            return true;
        }

        if (isGroupOwner(metadata, target)) {
            await sock.sendMessage(group, {
                text: "*لا يـمـكـن طـرد مـالـك الـمـجـمـوعـة*"
            });
            return true;
        }

        if (isAdmin(metadata, target)) {
            await sock.sendMessage(group, {
                text: "*لا يـمـكـن طـرد مـشـرف، أزل إشـرافـه أولًا*"
            });
            return true;
        }

        try {
            await sock.groupParticipantsUpdate(group, [targetId], "remove");

            // سيتم إرسال رسالة الطرد الكاملة مع الصورة من group-participants.update
        } catch (error) {
            console.error("[KICK]", error);

            await sock.sendMessage(group, {
                text: "*فـشـل الـطـرد، تـحـقّـق مـن صـلاحـيـات الـبـوت*"
            });
        }

        return true;
    }

    // الكتم
    if (commandIs(command, [".كتم"])) {
        if (!targetId) {
            await sock.sendMessage(group, {
                text:
                    "*اسـتـخـدم الأمـر بـالـرد عـلـى رسـالـة الـعـضـو أو مـنـشـنـه*\n" +
                    "*❒ الـمـدة: 1m إلـى 7d*\n" +
                    "*مـثـال: .mute 10m أو .كتم 2d*"
            });
            return true;
        }

        if (isAdmin(metadata, target)) {
            await sock.sendMessage(group, {
                text: "*لا يـمـكـن كـتـم مـشـرف*"
            });
            return true;
        }

        const durationToken = args.find(arg => /^\d+(m|h|d)$/i.test(arg));
        const duration = parseDuration(durationToken);

        if (!duration) {
            await sock.sendMessage(group, {
                text:
                    "*مـدة غـيـر صـحـيـحـة*\n" +
                    "*الـمـسـمـوح مـن دقـيـقـة إلـى 7 أيـام*\n" +
                    "*أمـثـلـة: 1m / 10m / 1h / 1d / 7d*"
            });
            return true;
        }

        setMute(group, targetId, duration);

        await sendMention(
            sock,
            group,
            targetId,
            `*تـم كـتـم ${getMentionText(targetId)} لـمـدة ${getDurationText(duration)} ✓*`
        );

        return true;
    }

    // فك الكتم
    if (commandIs(command, [".فك"])) {
        if (!targetId) {
            await sock.sendMessage(group, {
                text: "*اسـتـخـدم .فـك بـالـرد عـلـى رسـالـة الـعـضـو أو مـنـشـنـه*"
            });
            return true;
        }

        const removed = removeMute(group, targetId);

        await sendMention(
            sock,
            group,
            targetId,
            removed
                ? `*تـم فـك الـكـتـم عـن ${getMentionText(targetId)} ✓*`
                : "*هـذا الـعـضـو غـيـر مـكـتـوم حـالـيًـا*"
        );

        return true;
    }

    // الترقية
    if (commandIs(command, [".ترقية"])) {
        if (!targetId) {
            await sock.sendMessage(group, {
                text: "*اسـتـخـدم الأمـر بـالـرد عـلـى رسـالـة الـعـضـو أو مـنـشـنـه*"
            });
            return true;
        }

        if (isAdmin(metadata, target)) {
            await sock.sendMessage(group, {
                text: "*هـذا الـعـضـو مـشـرف بـالـفـعـل*"
            });
            return true;
        }

        try {
            await sock.groupParticipantsUpdate(group, [targetId], "promote");

            await sendMention(
                sock,
                group,
                targetId,
                `*تـمـت تـرقـيـة ${getMentionText(targetId)} إلـى مـشـرف ✓*`
            );
        } catch (error) {
            console.error("[PROMOTE]", error);

            await sock.sendMessage(group, {
                text: "*فـشـلـت الـتـرقـيـة، تـحـقّـق مـن صـلاحـيـات الـبـوت*"
            });
        }

        return true;
    }

    // إزالة الإشراف
    if (commandIs(command, [".تنزيل", ".استبعاد"])) {
        if (!targetId) {
            await sock.sendMessage(group, {
                text: "*اسـتـخـدم الأمـر بـالـرد عـلـى رسـالـة الـمـشـرف أو مـنـشـنـه*"
            });
            return true;
        }

        if (isGroupOwner(metadata, target)) {
            await sock.sendMessage(group, {
                text: "*لا يـمـكـن إزالـة إشـراف مـالـك الـمـجـمـوعـة*"
            });
            return true;
        }

        if (!isAdmin(metadata, target)) {
            await sock.sendMessage(group, {
                text: "*هـذا الـعـضـو لـيـس مـشـرفًـا*"
            });
            return true;
        }

        try {
            await sock.groupParticipantsUpdate(group, [targetId], "demote");

            await sendMention(
                sock,
                group,
                targetId,
                `*تـمـت إزالـة الإشـراف عـن ${getMentionText(targetId)} ✓*`
            );
        } catch (error) {
            console.error("[DEMOTE]", error);

            await sock.sendMessage(group, {
                text: "*تـعـذّرت إزالـة الإشـراف*"
            });
        }

        return true;
    }
    // قفل المجموعة
    if (commandIs(command, [".قفل"])) {
        try {
            await sock.groupSettingUpdate(group, "announcement");

            await sock.sendMessage(group, {
                text: "*تـم قـفـل الـمـجـمـوعـة، الـكـتـابـة لـلـمـشـرفـيـن فـقـط ✓*"
            });
        } catch (error) {
            console.error("[LOCK]", error);

            await sock.sendMessage(group, {
                text: "*تـعـذّر قـفـل الـمـجـمـوعـة*"
            });
        }

        return true;
    }

    // فتح المجموعة
    if (commandIs(command, [".فتح"])) {
        try {
            await sock.groupSettingUpdate(group, "not_announcement");

            await sock.sendMessage(group, {
                text: "*تـم فـتـح الـمـجـمـوعـة، يـمـكـن لـلأعـضـاء الـكـتـابـة ✓*"
            });
        } catch (error) {
            console.error("[UNLOCK]", error);

            await sock.sendMessage(group, {
                text: "*تـعـذّر فـتـح الـمـجـمـوعـة*"
            });
        }

        return true;
    }

    // عرض القوانين
    if (commandIs(command, [".قوانين"])) {
        const rules = getFinalRulesText();

        await sock.sendMessage(group, {
            text: rules
        });

        return true;
    }


    return false;
}

// ==================== الترحيب والوداع ====================

function getMoroccoTime() {
    return new Intl.DateTimeFormat("en-GB", {
        timeZone: "Africa/Casablanca",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false
    }).format(new Date());
}

async function getProfilePicture(sock, jid) {
    try {
        const url = await sock.profilePictureUrl(jid, "image");
        if (!url) return null;

        const response = await fetch(url);
        if (!response.ok) return null;

        const arrayBuffer = await response.arrayBuffer();
        return Buffer.from(arrayBuffer);
    } catch {
        return null;
    }
}

const imageFiles = {
    welcome: "./images/welcom.png",
    out: "./images/out.png",
    kick: "./images/kick.png"
};

function readEventImage(type) {
    const file = imageFiles[type];
    return file && fs.existsSync(file) ? fs.readFileSync(file) : null;
}

function getDateAndTime() {
    const formatter = new Intl.DateTimeFormat("en-GB", {
        timeZone: "Africa/Casablanca",
        day: "2-digit", month: "2-digit", year: "numeric",
        hour: "2-digit", minute: "2-digit", second: "2-digit",
        hour12: false
    });

    const parts = Object.fromEntries(
        formatter.formatToParts(new Date())
            .filter(({ type }) => type !== "literal")
            .map(({ type, value }) => [type, value])
    );

    return {
        date: `${parts.day}/${parts.month}/${parts.year}`,
        time: `${parts.hour}:${parts.minute}:${parts.second}`
    };
}

async function sendWelcome(sock, group, participantId) {
    let groupName = "مجموعتنا";
    let memberCount = "?";

    try {
        const metadata = await sock.groupMetadata(group);
        groupName = metadata.subject || groupName;
        memberCount = metadata.participants?.length ?? "?";
    } catch (error) {
        console.error("[WELCOME METADATA]", error.message);
    }

    const { date, time } = getDateAndTime();

    const caption =
        `✧ مـرحـبـا بـيـيـيـيـڪ ✨ @${participantId.split("@")[0]} 🤍\n\n` +
        `ꕤ 𓆩 Welcome 𓆪\n\n` +
        `❒ نـرحّـب بـانـضـمـام : @${participantId.split("@")[0]}\n` +
        `❒ اسـم الـكـروب : ${groupName}\n` +
        `❒ عـدد الأعـضـاء : ${memberCount}\n` +
        `❒ تـاريـخ الـانـضـمـام : ${date}\n` +
        `❒ وقـت الـانـضـمـام : ${time}\n\n` +
        `*✿ ثـورفـيـن يـرحّـب بـوجـودك، سـعـداء بـك 🌿*\n\n` +
        `> THORFINN ❀`;

    const picture = await getProfilePicture(sock, participantId);

    if (picture) {
        await sock.sendMessage(group, {
            image: picture,
            caption,
            mentions: [participantId]
        });
    } else if (readEventImage("welcome")) {
        await sock.sendMessage(group, {
            image: readEventImage("welcome"),
            caption,
            mentions: [participantId]
        });
    } else {
        await sock.sendMessage(group, {
            text: caption,
            mentions: [participantId]
        });
    }
}

async function sendManualWelcome(sock, group, participantId) {
    const caption =
        `*نـوّرت مـن جـديـد @${participantId.split("@")[0]} 🤍*\n\n` +
        "*ثـورفـيـن سـعـيـد بـعـودتـك، ومـكـانـك دائـمًـا بـيـنـنـا 🌿*";
    const picture = await getProfilePicture(sock, participantId);

    if (picture) {
        await sock.sendMessage(group, {
            image: picture,
            caption,
            mentions: [participantId]
        });
    } else if (readEventImage("welcome")) {
        await sock.sendMessage(group, {
            image: readEventImage("welcome"),
            caption,
            mentions: [participantId]
        });
    } else {
        await sock.sendMessage(group, {
            text: caption,
            mentions: [participantId]
        });
    }
}

async function sendGoodbye(sock, group, participantId) {
    let groupName = "مجموعتنا";
    let memberCount = "?";

    try {
        const metadata = await sock.groupMetadata(group);
        groupName = metadata.subject || groupName;
        memberCount = metadata.participants?.length ?? "?";
    } catch (error) {
        console.error("[GOODBYE METADATA]", error.message);
    }

    const { date, time } = getDateAndTime();

    const caption =
        `✧ مـع الـسـلامـة ✨ @${participantId.split("@")[0]} 🖤\n\n` +
        `ꕤ 𓆩 Goodbye 𓆪\n\n` +
        `❒ الـعـضـو : @${participantId.split("@")[0]}\n` +
        `❒ اسـم الـكـروب : ${groupName}\n` +
        `❒ عـدد الأعـضـاء : ${memberCount}\n` +
        `❒ تـاريـخ الـمـغـادرة : ${date}\n` +
        `❒ وقـت الـمـغـادرة : ${time}\n\n` +
        `*✿ بـالـتـوفـيـق فـي خـطـوتـك الـقـادمـة 🌿*\n\n` +
        `> THORFINN ❀`;

    const image = readEventImage("out");

    if (image) {
        await sock.sendMessage(group, {
            image,
            caption,
            mentions: [participantId]
        });
    } else {
        console.warn("[GOODBYE] لم يتم العثور على images/out.png.");
        await sock.sendMessage(group, {
            text: caption,
            mentions: [participantId]
        });
    }
}

async function sendKicked(sock, group, participantId) {
    let groupName = "مجموعتنا";
    let memberCount = "?";

    try {
        const metadata = await sock.groupMetadata(group);
        groupName = metadata.subject || groupName;
        memberCount = metadata.participants?.length ?? "?";
    } catch (error) {
        console.error("[KICKED METADATA]", error.message);
    }

    const { date, time } = getDateAndTime();
    const phone = participantId.split("@")[0];

    const caption =
        `✧ تـم طـرد الـعـضـو ✨ @${phone}\n\n` +
        `ꕤ 𓆩 Kicked Out 𓆪\n\n` +
        `❒ الـعـضـو الـمـطـرود : @${phone}\n` +
        `❒ اسـم الـكـروب : ${groupName}\n` +
        `❒ عـدد الأعـضـاء : ${memberCount}\n` +
        `❒ تـاريـخ الـطـرد : ${date}\n` +
        `❒ وقـت الـطـرد : ${time}\n\n` +
        `*✿ تـم تـطـبـيـق قـوانـيـن الـمـجـمـوعـة 🌿*\n\n` +
        `> THORFINN ❀`;

    const image = readEventImage("kick");

    if (image) {
        await sock.sendMessage(group, {
            image,
            caption,
            mentions: [participantId]
        });
    } else {
        console.warn("[KICKED] لم يتم العثور على images/kick.png.");
        await sock.sendMessage(group, {
            text: caption,
            mentions: [participantId]
        });
    }
}

async function sendWelcomeRules(sock, group) {
    const rules = getFinalRulesText();

    try {
        const sent = await sock.sendMessage(group, {
            text: rules
        });

        setTimeout(async () => {
            try {
                await deleteMessage(sock, group, sent.key);
            } catch (error) {
                console.error("[RULES DELETE]", error);
            }
        }, 60 * 1000);
    } catch (error) {
        console.error("[RULES]", error);
    }
}

async function handleParticipantUpdate(sock, update) {
    try {
        const group = update.id;

        if (!isAllowedGroup(group)) return;

        invalidateGroupMetadataCache(group);

        const participants = update.participants || [];

        if (update.action === "add") {
            for (const item of participants) {
                const id = getParticipantId(item) ||
                    (typeof item === "string" ? item : null);

                if (!id) continue;

                await sendWelcome(sock, group, id);
            }
        }

        if (update.action === "remove") {
            const author = update.author || update.authorAlt || "";

            for (const item of participants) {
                const id = getParticipantId(item) ||
                    (typeof item === "string" ? item : null);

                if (!id) continue;

                const leavingVoluntarily = !author ||
                    Boolean(findParticipant([item], [author]));

                if (leavingVoluntarily) {
                    await sendGoodbye(sock, group, id);
                } else {
                    await sendKicked(sock, group, id);
                }
            }
        }
    } catch (error) {
        console.error("[GROUP] خطأ في الترحيب أو الوداع:", error);
    }
}

// ==================== معالجة الرسائل ====================

async function handleMessage(sock, message, fromHistory = false) {
    if (!message?.message || !message.key) return;

    const group = message.key.remoteJid;

    if (!group || !group.endsWith("@g.us")) return;
    if (!isAllowedGroup(group)) return;

    const id = getMessageId(message);

    if (id && processedMessages.has(id)) return;

    if (id) {
        processedMessages.add(id);

        if (processedMessages.size > 10000) {
            const first = processedMessages.values().next().value;
            processedMessages.delete(first);
        }
    }

    try {
        const metadata = await getCachedGroupMetadata(sock, group);

        const senderIdentifiers = [
            message.key.participant,
            message.key.participantAlt
        ].filter(Boolean);

        if (message.key.fromMe) {
            senderIdentifiers.push(...getBotIdentifiers(sock));
        }

        const sender = findParticipant(
            metadata.participants,
            senderIdentifiers
        );

        if (!sender) {
            console.warn("[MESSAGE] لم يتم التعرف على مرسل الرسالة:", {
                group,
                messageId: id,
                participant: message.key.participant,
                participantAlt: message.key.participantAlt
            });
            return;
        }

        const senderId = getParticipantId(sender);
        if (!senderId) return;

        const senderIsAdmin = isAdmin(metadata, sender);
        rememberStickerMessage(group, message);
        rememberGroupMessage(group, message);

        if (!fromHistory) {
            await reactToKeywordMessage(sock, group, message);
            const handled = await handleCommand(
                sock,
                message,
                metadata,
                sender
            );

            if (handled) return;
        }

        if (message.key.fromMe || senderIsAdmin) return;

        const text = getText(message);

        if (!fromHistory && isContactMessage(message)) {
            const deleted = await deleteMessage(sock, group, message.key);
            if (deleted) countDeletedMessages(group, senderId);
            await addWarning(sock, group, sender, CONTACT_REASON_TEXT, metadata);
            return;
        }

        // منع روابط دعوات المجموعات
        if (hasGroupInvite(text)) {
            if (fromHistory) return;

            rememberInviteLink(group, senderId, message.key);
            scheduleInviteBatch(
                sock,
                group,
                senderId,
                sender,
                metadata,
                message.key
            );
            return;
        }

        // روابط القنوات تمر عبر نفس دفعة الروابط حتى يطبق النظام
        // الحذف الكامل قبل الإنذار أو الطرد.
        if (hasWhatsAppChannelLink(text)) {
            rememberInviteLink(group, senderId, message.key);
            scheduleInviteBatch(
                sock,
                group,
                senderId,
                sender,
                metadata,
                message.key
            );
            return;
        }

        if (fromHistory) return;

        // حذف رسائل العضو المكتوم
        if (isMuted(group, senderId)) {
            const deleted = await deleteMessage(sock, group, message.key);
            if (deleted) countDeletedMessages(group, senderId);
            return;
        }

    } catch (error) {
        console.error(
            "[MESSAGE] خطأ في المعالجة:",
            error.stack || error.message
        );
    }
}

// ==================== التنظيف الدوري ====================


setInterval(() => {
    warnings = {};
    memberStats = {};
    saveJSON(WARNINGS_FILE, warnings);
    saveJSON(STATS_FILE, memberStats);
}, 3 * 24 * 60 * 60 * 1000);

setInterval(() => {
    const now = Date.now();

    for (const [key, entries] of inviteLinkHistory) {
        const valid = entries.filter(
            entry => now - entry.time <= INVITE_LINK_CLEANUP_WINDOW
        );

        if (valid.length) inviteLinkHistory.set(key, valid);
        else inviteLinkHistory.delete(key);
    }

}, 60_000);

// ==================== الاتصال ====================

let isConnecting = false;
let reconnectTimer = null;
let resettingAuth = false;

function getDisconnectStatus(error) {
    return (
        error?.output?.statusCode ??
        error?.statusCode ??
        error?.data?.statusCode ??
        null
    );
}

function scheduleReconnect(delay = 5000) {
    if (reconnectTimer || resettingAuth) return;

    reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        connect().catch(error => {
            console.error("[RECONNECT] خطأ:", error.stack || error.message);
            scheduleReconnect(10000);
        });
    }, delay);
}

async function resetAuthSession() {
    if (resettingAuth) return;

    resettingAuth = true;

    try {
        await fs.promises.rm(AUTH_DIR, {
            recursive: true,
            force: true
        });

        console.log("[AUTH] تم حذف جلسة auth_info القديمة.");
        console.log("[AUTH] سيتم إنشاء جلسة جديدة وعرض QR.");
    } catch (error) {
        console.error("[AUTH] فشل حذف جلسة auth_info:", error.message);
    } finally {
        resettingAuth = false;
    }
}

async function connect() {
    if (isConnecting || resettingAuth) return;

    isConnecting = true;

    try {
        const { state, saveCreds } =
            await useMultiFileAuthState(AUTH_DIR);

        const sock = makeWASocket({
            auth: state,
            printQRInTerminal: false,
            browser: [BOT_NAME, "Chrome", "1.0.0"],
            markOnlineOnConnect: false,
            syncFullHistory: false,
            getMessage: async () => undefined
        });

        sock.ev.on("creds.update", saveCreds);

        sock.ev.on("messages.upsert", async ({ messages, type }) => {
            if (type !== "notify") return;

            for (const message of messages || []) {
                enqueueMessage(message, async () => {
                    await handleMessage(
                        sock,
                        message,
                        type === "append"
                    );
                });
            }
        });

        sock.ev.on("messaging-history.set", async ({ messages }) => {
            for (const message of messages || []) {
                const group = message?.key?.remoteJid;

                if (!isAllowedGroup(group)) continue;

                enqueueMessage(message, async () => {
                    await handleMessage(sock, message, true);
                });
            }
        });

        sock.ev.on("group-participants.update", async update => {
            await handleParticipantUpdate(sock, update);
        });

        sock.ev.on("connection.update", async update => {
            const { connection, lastDisconnect, qr } = update;

            if (qr && !state.creds.registered) {
                console.log("\n==============================");
                console.log("امسح QR من تطبيق WhatsApp:");
                qrcode.generate(qr, { small: true });
                console.log("==============================\n");
            }

            if (connection === "open") {
                isConnecting = false;

                console.log("================================");
                console.log(`       ${BOT_NAME}`);
                console.log(`${BOT_NAME} is online ✓`);
                console.log("================================");
                console.log("Bot ID:", sock.user?.id);
                console.log("Connected to allowed groups ✓");

                for (const group of ALLOWED_GROUPS) {
                    console.log(" -", group);
                }
            }

            if (connection === "close") {
                isConnecting = false;

                const statusCode = getDisconnectStatus(
                    lastDisconnect?.error
                );

                if (statusCode === DisconnectReason.loggedOut) {
                    console.log("[AUTH] تم إلغاء الربط. سيتم طلب QR جديد.");

                    if (reconnectTimer) {
                        clearTimeout(reconnectTimer);
                        reconnectTimer = null;
                    }

                    await resetAuthSession();
                    scheduleReconnect(1000);
                    return;
                }

                console.log("[CONNECTION] انقطاع مؤقت، إعادة الاتصال دون QR...");
                scheduleReconnect(5000);
            }
        });
    } catch (error) {
        isConnecting = false;

        console.error(
            "Startup error:",
            error.stack || error.message
        );

        scheduleReconnect(10000);
    }
}

// ==================== تشغيل البوت ====================

console.log(`${BOT_NAME} is starting...`);

connect();

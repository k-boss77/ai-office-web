"use strict";

const CONFIG = window.AI_OFFICE_CONFIG;
const NAMES = { web: "대표님", muse: "뮤즈", pickle: "피클", rok: "록비서", click: "클릭", butjjang: "붓짱", bird: "버드", gemini: "제미나이", claude: "클로드", gpt: "챗지피티" };
const AVATARS = { web: "👑", muse: "🟣", pickle: "🟢", rok: "🔵", click: "🟠", butjjang: "🌸", bird: "🐦", gemini: "🔷", claude: "🧡", gpt: "🤖" };

let sessionToken = sessionStorage.getItem("ai-office-session") || "";
let mode = "meeting";           // "meeting" | "one-on-one"
let oneOnOneTarget = null;
let meetingTurns = Number(sessionStorage.getItem("ai-office-turns") || 12);
let discussionMode = sessionStorage.getItem("ai-office-discuss") || "free"; // "free" | "round"
let activeMeetingId = null;
let pollTimer = null;
let lastItems = [];             // 대화 저장용 최근 피드
let replyTarget = null;         // {id, name, text} 답글 대상 말풍선
let selectedAgendaId = null;    // 회의 시작 시 연동할 안건
let lastAgendas = [];
let pendingAttachments = [];    // 업로드 완료, 전송 대기 중인 첨부 메타데이터
let conclusionExpanded = sessionStorage.getItem("ai-office-conclusion-expanded") === "1";

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

async function api(path, options = {}) {
  const resp = await fetch(CONFIG.RELAY_URL + path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${sessionToken}`,
      ...(options.headers || {}),
    },
  });
  if (resp.status === 401) { logout(); throw new Error("세션 만료"); }
  if (!resp.ok) {
    const data = await resp.json().catch(() => ({}));
    throw new Error(data.detail || `요청 실패 (${resp.status})`);
  }
  return resp.json();
}

// ------------------------------------------------------------------ 로그인

function showRoom(email) {
  $("#login-gate").hidden = true;
  $("#room").hidden = false;
  $("#who").textContent = email || "";
  refreshFeed();
  pollTimer = setInterval(refreshFeed, 5000);
}

function logout() {
  sessionToken = "";
  sessionStorage.removeItem("ai-office-session");
  clearInterval(pollTimer);
  $("#room").hidden = true;
  $("#login-gate").hidden = false;
}

async function onGoogleCredential(response) {
  try {
    const resp = await fetch(CONFIG.RELAY_URL + "/api/auth/google", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id_token: response.credential }),
    });
    if (!resp.ok) throw new Error("허용되지 않은 계정이거나 로그인에 실패했습니다.");
    const data = await resp.json();
    sessionToken = data.session_token;
    sessionStorage.setItem("ai-office-session", sessionToken);
    showRoom(data.email);
  } catch (err) {
    $("#login-error").textContent = err.message;
  }
}

window.addEventListener("load", () => {
  $$(".pill").forEach((p) =>
    p.classList.toggle("on", Number(p.dataset.turns) === meetingTurns));
  $$(".discuss").forEach((b) =>
    b.classList.toggle("on", b.dataset.discuss === discussionMode));
  if (sessionToken) { showRoom(""); return; }
  const init = () => {
    if (!window.google?.accounts?.id) { setTimeout(init, 300); return; }
    google.accounts.id.initialize({
      client_id: CONFIG.GOOGLE_CLIENT_ID,
      callback: onGoogleCredential,
    });
    google.accounts.id.renderButton($("#google-btn"),
      { theme: "outline", size: "large", text: "signin_with" });
  };
  init();
});

$("#logout").addEventListener("click", logout);

// ------------------------------------------------------------------ 컨트롤

$$(".toggle").forEach((btn) =>
  btn.addEventListener("click", () => btn.classList.toggle("on")));

$("#mode-meeting").addEventListener("click", () => {
  mode = "meeting"; oneOnOneTarget = null;
  $$(".mode").forEach((b) => b.classList.toggle("on", b.id === "mode-meeting"));
  $("#turn-row").style.display = "";
  $("#discussion-row").style.display = "";
});

$$(".one-on-one").forEach((btn) =>
  btn.addEventListener("click", () => {
    mode = "one-on-one"; oneOnOneTarget = btn.dataset.agent;
    $$(".mode").forEach((b) => b.classList.toggle("on", b === btn));
    $("#turn-row").style.display = "none";
    $("#discussion-row").style.display = "none";
  }));

$$(".pill").forEach((btn) =>
  btn.addEventListener("click", () => {
    meetingTurns = Number(btn.dataset.turns);
    sessionStorage.setItem("ai-office-turns", meetingTurns);
    $$(".pill").forEach((p) => p.classList.toggle("on", p === btn));
  }));

$$(".discuss").forEach((btn) =>
  btn.addEventListener("click", () => {
    discussionMode = btn.dataset.discuss;
    sessionStorage.setItem("ai-office-discuss", discussionMode);
    $$(".discuss").forEach((b) => b.classList.toggle("on", b === btn));
  }));

$("#end-btn").addEventListener("click", async () => {
  if (!activeMeetingId) return;
  try {
    await api("/api/chat/end", {
      method: "POST",
      body: JSON.stringify({ meeting_id: activeMeetingId }),
    });
    refreshFeed();
  } catch (err) { setStatus(err.message); }
});

$("#extend-btn").addEventListener("click", async () => {
  if (!activeMeetingId) return;
  try {
    await api("/api/chat/extend", {
      method: "POST",
      body: JSON.stringify({ meeting_id: activeMeetingId, add_turns: 4 }),
    });
    refreshFeed();
  } catch (err) { setStatus(err.message); }
});

function selectedParticipants() {
  return $$(".toggle.on").map((b) => b.dataset.agent);
}

// ------------------------------------------------------------------ 피드

function setStatus(text) { $("#status-line").textContent = text; }

function renderFeed(data) {
  lastItems = data.items || [];
  renderBriefing(data);
  renderConclusion(data);
  renderAgendas(data.agendas || []);
  const feed = $("#feed");
  const nearBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 120;
  feed.innerHTML = "";

  for (const item of data.items) {
    if (item.kind === "conclusion") {
      feed.appendChild(conclusionFeedCard(item));
    } else if (item.kind === "summary") {
      feed.appendChild(summaryCard(item));
    } else if (item.source === "web") {
      feed.appendChild(bubble("web", item.message, item));
    } else if (item.passed) {
      feed.appendChild(passBadge(item.source));
    } else if (item.reply || (item.attachments || []).length) {
      feed.appendChild(bubble(item.source, item.reply || "", item));
    } else if (item.status === "pending") {
      feed.appendChild(bubble(item.source, "답변을 준비하고 있어요…", item, true));
    }
  }

  const active = data.active_meetings || [];
  activeMeetingId = active.length ? active[active.length - 1].meeting_id : null;
  $("#extend-btn").hidden = !activeMeetingId;
  $("#end-btn").hidden = !activeMeetingId;
  if (active.length) {
    const m = active[active.length - 1];
    const names = m.participants.map((p) => NAMES[p]).join(" · ");
    if (m.mode === "free") {
      const queue = (m.claim_queue || []).map((p) => `✋ ${NAMES[p]}`).join(" → ");
      const mentioned = (m.mentioned || []).map((p) => `@${NAMES[p]}`).join(" ");
      let state = queue ? `발언 큐: ${queue}` :
        (mentioned ? `${mentioned} 지목 대기 중` : "손들기 대기 중");
      setStatus(`💬 자유 토론 (${names}, 발언 ${m.speech_count || 0}/${m.meeting_turns}) — ${state}`);
    } else {
      setStatus(`🤝 순서제 회의 (${names}, 최대 ${m.meeting_turns}턴) — 다음 답변을 기다려요`);
    }
  } else {
    setStatus("");
  }
  if (nearBottom) feed.scrollTop = feed.scrollHeight;

  const unacked = data.items.filter((i) => !i.acked && i.status === "done").map((i) => i.id);
  if (unacked.length) {
    api("/api/chat/ack", { method: "POST", body: JSON.stringify({ ids: unacked }) })
      .catch(() => {});
  }
}

function quoteBlock(item) {
  const quote = item.reply_quote ||
    (item.reply_to ? (() => {
      const original = lastItems.find((i) => i.id === item.reply_to);
      if (!original) return null;
      const text = original.source === "web" ? original.message
        : (original.reply || "");
      return { name: NAMES[original.source], text: snippet(text, 120) };
    })() : null);
  if (!quote) return null;
  const el = document.createElement("div");
  el.className = "reply-quote";
  const who = document.createElement("strong");
  who.textContent = `↩ ${quote.name}에게 답글`;
  const body = document.createElement("span");
  body.textContent = quote.text;
  el.append(who, body);
  return el;
}

function replyButton(item, name, text) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "reply-btn";
  btn.textContent = "↩ 답글";
  btn.addEventListener("click", () => setReplyTarget(item.id, name, text));
  return btn;
}

function setReplyTarget(id, name, text) {
  replyTarget = { id, name, text: snippet(text, 80) };
  $("#reply-bar-text").textContent = `↩ ${name}: ${replyTarget.text}`;
  $("#reply-bar").hidden = false;
  $("#input").focus();
}

function clearReplyTarget() {
  replyTarget = null;
  $("#reply-bar").hidden = true;
  $("#reply-bar-text").textContent = "";
}

$("#reply-cancel").addEventListener("click", clearReplyTarget);

// 말풍선 작성 시각: 항상 KST(UTC+9) 기준. 오늘이면 HH:MM, 다른 날이면 MM/DD HH:MM
function messageIso(item) {
  if (!item) return "";
  // 대표님 글은 보낸 시각, 비서 답글은 답한 시각(없으면 생성 시각)
  return item.source === "web"
    ? (item.created_at || "")
    : (item.replied_at || item.created_at || "");
}

function kstParts(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return null;
  return new Date(d.getTime() + 9 * 3600 * 1000); // KST = UTC+9 (서머타임 없음)
}

function kstClock(iso) {
  const k = kstParts(iso);
  if (!k) return "";
  const now = new Date(Date.now() + 9 * 3600 * 1000);
  const pad = (n) => String(n).padStart(2, "0");
  const hhmm = `${pad(k.getUTCHours())}:${pad(k.getUTCMinutes())}`;
  const sameDay = k.getUTCFullYear() === now.getUTCFullYear() &&
    k.getUTCMonth() === now.getUTCMonth() &&
    k.getUTCDate() === now.getUTCDate();
  if (sameDay) return hhmm;
  const monthDay = `${pad(k.getUTCMonth() + 1)}/${pad(k.getUTCDate())}`;
  return k.getUTCFullYear() === now.getUTCFullYear()
    ? `${monthDay} ${hhmm}` : `${k.getUTCFullYear()}/${monthDay} ${hhmm}`;
}

function kstFull(iso) {
  const k = kstParts(iso);
  if (!k) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${k.getUTCFullYear()}-${pad(k.getUTCMonth() + 1)}-${pad(k.getUTCDate())} ` +
         `${pad(k.getUTCHours())}:${pad(k.getUTCMinutes())} KST`;
}

function bubble(source, text, item, pending = false) {
  const wrap = document.createElement("div");
  wrap.className = `msg ${source}`;
  const inner = document.createElement("div");
  const meta = document.createElement("div");
  meta.className = "meta";
  meta.textContent = `${AVATARS[source]} ${NAMES[source]}`;
  if (item.turn_index && item.meeting_turns > 1) {
    const badge = document.createElement("span");
    badge.className = "badge";
    badge.textContent = item.mode === "free"
      ? `발언 ${item.turn_index}/${item.meeting_turns}`
      : `회의 ${item.turn_index}/${item.meeting_turns}`;
    meta.appendChild(badge);
  }
  if (!pending) {
    const iso = messageIso(item);
    const stamp = kstClock(iso);
    if (stamp) {
      const timeEl = document.createElement("span");
      timeEl.className = "msg-time";
      timeEl.textContent = stamp;
      const full = kstFull(iso);
      if (full) timeEl.title = full;
      meta.appendChild(timeEl);
    }
    meta.appendChild(replyButton(item, NAMES[source], text));
  }
  const body = document.createElement("div");
  body.className = "bubble" + (pending ? " pending" : "");
  const quote = quoteBlock(item);
  if (quote) body.appendChild(quote);
  const textEl = document.createElement("span");
  // 첨부만 보낸 메시지의 자리표시 문구는 숨긴다
  const showText = !(text === "(첨부 파일)" && (item.attachments || []).length);
  if (showText && text) {
    textEl.innerHTML = highlightMentions(text);
    body.appendChild(textEl);
  }
  const attached = attachmentBlock(item);
  if (attached) body.appendChild(attached);
  inner.append(meta, body);
  wrap.appendChild(inner);
  return wrap;
}

function passBadge(source) {
  const wrap = document.createElement("div");
  wrap.className = "pass-line";
  wrap.textContent = `${NAMES[source]} 패스`;
  return wrap;
}

function highlightMentions(text) {
  const esc = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return esc.replace(/@(뮤즈|피클|록비서|클릭|붓짱|버드|제미나이|클로드|챗지피티|muse|pickle|rok|click|butjjang|bird|gemini|claude|gpt|chatgpt)\b/gi,
    '<mark class="mention">@$1</mark>');
}

async function refreshFeed() {
  if (!sessionToken) return;
  try {
    renderFeed(await api("/api/chat/feed"));
  } catch (err) {
    if (err.message !== "세션 만료") setStatus("연결 확인 중… " + err.message);
  }
}

// ------------------------------------------------------------------ 첨부 파일

const ATTACH_LIMITS = { image: 10, video: 50, file: 20 }; // MB

function attachKind(file) {
  if (file.type.startsWith("image/")) return "image";
  if (file.type.startsWith("video/")) return "video";
  return "file";
}

function fmtSize(bytes) {
  if (bytes >= 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + "MB";
  return Math.max(1, Math.round(bytes / 1024)) + "KB";
}

function attachmentBlock(item) {
  const list = item.attachments || [];
  if (!list.length) return null;
  const wrap = document.createElement("div");
  wrap.className = "attachments";
  for (const meta of list) {
    const url = CONFIG.RELAY_URL + meta.url;
    if (meta.kind === "image") {
      const link = document.createElement("a");
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener";
      const img = document.createElement("img");
      img.src = url;
      img.alt = meta.filename;
      img.loading = "lazy";
      img.className = "attach-image";
      link.appendChild(img);
      wrap.appendChild(link);
    } else if (meta.kind === "video") {
      const video = document.createElement("video");
      video.src = url;
      video.controls = true;
      video.preload = "metadata";
      video.className = "attach-video";
      wrap.appendChild(video);
    } else {
      const link = document.createElement("a");
      link.href = url;
      link.className = "attach-file";
      link.textContent = `📄 ${meta.filename} (${fmtSize(meta.size)}) 다운로드`;
      wrap.appendChild(link);
    }
  }
  return wrap;
}

function renderAttachBar() {
  const bar = $("#attach-bar");
  bar.innerHTML = "";
  bar.hidden = !pendingAttachments.length;
  for (const meta of pendingAttachments) {
    const chip = document.createElement("span");
    chip.className = "attach-chip";
    const icon = meta.kind === "image" ? "🖼️" : meta.kind === "video" ? "🎬" : "📄";
    chip.textContent = `${icon} ${meta.filename} (${fmtSize(meta.size)})`;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "attach-remove";
    remove.textContent = "✕";
    remove.title = "첨부 취소";
    remove.addEventListener("click", () => {
      pendingAttachments = pendingAttachments.filter((m) => m.id !== meta.id);
      renderAttachBar();
    });
    chip.appendChild(remove);
    bar.appendChild(chip);
  }
}

async function uploadFiles(files) {
  for (const file of files) {
    const kind = attachKind(file);
    const limit = ATTACH_LIMITS[kind];
    const label = kind === "image" ? "사진" : kind === "video" ? "영상" : "파일";
    if (file.size > limit * 1024 * 1024) {
      setStatus(`${label}은 ${limit}MB까지 올릴 수 있어요: ${file.name} (${fmtSize(file.size)})`);
      continue;
    }
    if (pendingAttachments.length >= 10) {
      setStatus("첨부는 메시지당 최대 10개까지예요.");
      break;
    }
    setStatus(`업로드 중… ${file.name}`);
    try {
      const form = new FormData();
      form.append("file", file);
      const resp = await fetch(CONFIG.RELAY_URL + "/api/chat/upload", {
        method: "POST",
        headers: { Authorization: `Bearer ${sessionToken}` },
        body: form,
      });
      if (resp.status === 401) { logout(); return; }
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.detail || `업로드 실패 (${resp.status})`);
      pendingAttachments.push(data.attachment);
      renderAttachBar();
      setStatus(`첨부 준비 완료: ${file.name}. 보내기를 누르면 함께 전송돼요.`);
    } catch (err) {
      setStatus(err.message);
    }
  }
  $("#input").focus();
}

$("#attach-btn").addEventListener("click", () => $("#file-input").click());
$("#file-input").addEventListener("change", (event) => {
  uploadFiles([...event.target.files]);
  event.target.value = "";
});

// 끌어다 놓기
const roomEl = $("#room");
roomEl.addEventListener("dragover", (event) => {
  event.preventDefault();
  roomEl.classList.add("dragging");
});
roomEl.addEventListener("dragleave", (event) => {
  if (!roomEl.contains(event.relatedTarget)) roomEl.classList.remove("dragging");
});
roomEl.addEventListener("drop", (event) => {
  event.preventDefault();
  roomEl.classList.remove("dragging");
  const files = [...(event.dataTransfer?.files || [])];
  if (files.length) uploadFiles(files);
});

// 붙여넣기 (스크린샷 등)
$("#input").addEventListener("paste", (event) => {
  const files = [...(event.clipboardData?.files || [])];
  if (files.length) {
    event.preventDefault();
    uploadFiles(files);
  }
});

// ------------------------------------------------------------------ 전송

$("#composer").addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = $("#input");
  const message = input.value.trim();
  if (!message && !pendingAttachments.length) return;

  let payload;
  if (mode === "one-on-one") {
    payload = { message, participants: [oneOnOneTarget], meeting_turns: 1,
                target: oneOnOneTarget, agenda_id: selectedAgendaId };
  } else {
    const participants = selectedParticipants();
    if (!participants.length) { setStatus("참가 비서를 한 명 이상 선택하세요."); return; }
    payload = { message, participants, mode: discussionMode,
                meeting_turns: meetingTurns, target: null,
                meeting_id: activeMeetingId,
                // 진행 중 회의 개입에는 안건을 새로 붙이지 않는다
                agenda_id: activeMeetingId ? null : selectedAgendaId };
  }
  if (replyTarget) payload.reply_to = replyTarget.id;
  if (pendingAttachments.length) {
    payload.attachments = pendingAttachments.map((m) => m.id);
  }

  input.value = "";
  try {
    await api("/api/chat/send", { method: "POST", body: JSON.stringify(payload) });
    clearReplyTarget();
    pendingAttachments = [];
    renderAttachBar();
    if (payload.agenda_id) selectedAgendaId = null;
    refreshFeed();
  } catch (err) {
    input.value = message;
    setStatus(err.message);
  }
});

// Enter 전송 (Shift+Enter 줄바꿈, 한글 조합 중에는 전송 안 함)
$("#input").addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    $("#composer").requestSubmit();
  }
});

// ------------------------------------------------------------------ 아침 브리핑 카드

const DECISION_WORDS = /결정|합의|확정|승인|하기로|채택/;
const TODO_WORDS = /일정|할 일|할일|마감|예정|오늘|내일|준비/;

function sameDay(iso, ref) {
  if (!iso) return false;
  const d = new Date(iso);
  return d.getFullYear() === ref.getFullYear() &&
         d.getMonth() === ref.getMonth() &&
         d.getDate() === ref.getDate();
}

function visibleMessages(items) {
  // 대표님 지시 + 비서 발언만 (패스·대기 제외)
  const msgs = [];
  for (const item of items) {
    if (item.kind === "summary" || item.kind === "conclusion") continue;
    if (item.source === "web") {
      msgs.push({ source: "web", name: NAMES.web, at: item.created_at, text: item.message });
    } else if (item.reply) {
      msgs.push({ source: item.source, name: NAMES[item.source], at: item.replied_at, text: item.reply });
    }
  }
  return msgs;
}

function snippet(text, max = 90) {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? flat.slice(0, max) + "…" : flat;
}

function briefList(el, lines, emptyText) {
  el.innerHTML = "";
  if (!lines.length) {
    const span = document.createElement("span");
    span.className = "brief-empty";
    span.textContent = emptyText;
    el.appendChild(span);
    return;
  }
  const ul = document.createElement("ul");
  for (const line of lines) {
    const li = document.createElement("li");
    li.textContent = line;
    ul.appendChild(li);
  }
  el.appendChild(ul);
}

function renderBriefing(data) {
  const items = data.items || [];
  const today = new Date();
  const msgs = visibleMessages(items);
  const todayMsgs = msgs.filter((m) => sameDay(m.at, today));
  const agendas = (data.agendas || []).map((a) => ({ raw: a, ...parseAgendaTitle(a.title) }));

  // ① 오늘 할 일: 피클·뮤즈 담당으로 등록된 미완료 안건.
  //    등록된 게 없으면 오늘 그 비서가 보고한 할 일 메시지로 대신 채운다.
  for (const agent of ["pickle", "muse"]) {
    const mine = agendas
      .filter((a) => a.owner === agent && a.raw.status !== "done")
      .slice(0, 3)
      .map((a) => `${AGENDA_STATUS_ICON[a.raw.status] || ""} ${snippet(a.title, 60)}`.trim());
    const reported = mine.length ? mine : todayMsgs
      .filter((m) => m.source === agent && TODO_WORDS.test(m.text))
      .slice(-3)
      .map((m) => snippet(m.text));
    briefList($(`#brief-today-${agent}`), reported, "등록된 할 일 없음");
  }

  // ② 새 결정: 오늘 결정 키워드 포함 메시지. 없으면 '새 결정 없음' 배지
  const cardDecisions = (data.latest_conclusion &&
      sameDay(data.latest_conclusion.created_at, today))
    ? (data.latest_conclusion.decided || []).slice(-3)
    : [];
  const decisions = cardDecisions.length ? cardDecisions : todayMsgs
    .filter((m) => DECISION_WORDS.test(m.text))
    .slice(-3)
    .map((m) => `${m.name}: ${snippet(m.text)}`);
  const decEl = $("#brief-decisions");
  if (!decisions.length) {
    decEl.innerHTML = "";
    const badge = document.createElement("span");
    badge.className = "no-decision-badge";
    badge.textContent = "새 결정 없음";
    decEl.appendChild(badge);
  } else {
    briefList(decEl, decisions, "새 결정 없음");
  }

  // ③ 막힌 일: 대표님 확인이 필요한 것만 모은다
  //    (승인 필요 · 보류된 것 · 대표님 담당 미완료 안건)
  const blocked = [];
  const card = data.latest_conclusion;
  if (card) {
    if (card.approval_needed === true) {
      blocked.push("대표님 승인 필요");
    } else if (typeof card.approval_needed === "string" && card.approval_needed.trim()) {
      blocked.push(`승인 필요: ${snippet(card.approval_needed, 60)}`);
    }
    for (const held of (card.held || []).slice(0, 2)) {
      blocked.push(`보류: ${snippet(held, 60)}`);
    }
  }
  for (const a of agendas.filter((x) => x.owner === "web" && x.raw.status !== "done").slice(0, 2)) {
    blocked.push(`대표님 확인: ${snippet(a.title, 60)}`);
  }
  briefList($("#brief-blocked"), blocked.slice(0, 4), "막힌 일 없음");
}

$("#briefing-toggle").addEventListener("click", () => {
  const grid = $("#briefing-grid");
  const collapsed = grid.hidden = !grid.hidden;
  $("#briefing-toggle").setAttribute("aria-expanded", String(!collapsed));
  $("#briefing-arrow").textContent = collapsed ? "▸" : "▾";
  sessionStorage.setItem("ai-office-briefing-collapsed", collapsed ? "1" : "");
});

// 모바일은 기본 접힘(대화부터 보이게), 사용자가 펼친 적 있으면 그 선택 유지
const briefingPref = sessionStorage.getItem("ai-office-briefing-collapsed");
if (briefingPref === "1" || (briefingPref === null && window.matchMedia("(max-width: 640px)").matches)) {
  $("#briefing-grid").hidden = true;
  $("#briefing-toggle").setAttribute("aria-expanded", "false");
  $("#briefing-arrow").textContent = "▸";
}

// 설정 패널(참가·방식·토론·상한·기록) 숨기기: 기본 보이기, 숨기면 선택 유지
function setControlsHidden(hidden) {
  $("#controls").hidden = hidden;
  $("#controls-toggle").setAttribute("aria-expanded", String(!hidden));
  $("#controls-toggle").firstChild.textContent = hidden ? "⚙️ 설정 보이기 " : "⚙️ 설정 숨기기 ";
  $("#controls-arrow").textContent = hidden ? "▸" : "▾";
}
$("#controls-toggle").addEventListener("click", () => {
  const hidden = !$("#controls").hidden;
  setControlsHidden(hidden);
  localStorage.setItem("ai-office-controls-hidden", hidden ? "1" : "");
});
if (localStorage.getItem("ai-office-controls-hidden") === "1") setControlsHidden(true);

// ------------------------------------------------------------------ 기록 (저장·요약·비우기)

function fmtTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
         `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function stamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}` +
         `-${pad(d.getHours())}${pad(d.getMinutes())}`;
}

function downloadMarkdown(filename, text) {
  const blob = new Blob([text], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function conversationMarkdown(items) {
  const lines = [`# AI 회의실 대화 기록`, ``, `저장 시각: ${fmtTime(new Date().toISOString())}`, ``];
  for (const item of items) {
    if (item.kind === "conclusion" && item.conclusion) {
      const c = item.conclusion;
      lines.push(`## 📌 결론 카드 (${fmtTime(item.created_at)})`, ``,
        `- 결정된 것: ${(c.decided || []).join(" / ") || "없음"}`,
        `- 보류된 것: ${(c.held || []).join(" / ") || "없음"}`,
        `- 담당자: ${Object.entries(c.owners || {}).map(([k, v]) => `${k}=${v}`).join(", ") || "없음"}`,
        `- 대표님 승인 필요: ${approvalText(c.approval_needed)}`, ``);
    } else if (item.kind === "summary") {
      if (item.reply) lines.push(`## 📝 대화 요약 (${fmtTime(item.replied_at)})`, ``, item.reply, ``);
    } else if (item.source === "web") {
      if (item.reply_quote) lines.push(`> ↩ ${item.reply_quote.name}: ${item.reply_quote.text}`, ``);
      lines.push(`**👑 대표님** (${fmtTime(item.created_at)})`, ``, item.message, ``);
      for (const m of item.attachments || []) {
        lines.push(`- 첨부: ${m.filename} (${m.kind}, ${fmtSize(m.size)}) ${CONFIG.RELAY_URL}${m.url}`, ``);
      }
    } else if (item.passed) {
      lines.push(`> ${NAMES[item.source]} 패스`, ``);
    } else if (item.reply || (item.attachments || []).length) {
      if (item.reply_quote) lines.push(`> ↩ ${item.reply_quote.name}: ${item.reply_quote.text}`, ``);
      lines.push(`**${AVATARS[item.source]} ${NAMES[item.source]}** (${fmtTime(item.replied_at)})`,
                 ``, item.reply || "", ``);
      for (const m of item.attachments || []) {
        lines.push(`- 첨부: ${m.filename} (${m.kind}, ${fmtSize(m.size)}) ${CONFIG.RELAY_URL}${m.url}`, ``);
      }
    }
  }
  return lines.join("\n");
}

function summaryCard(item) {
  const card = document.createElement("div");
  card.className = "summary-card";
  const title = document.createElement("div");
  title.className = "summary-title";
  title.textContent = item.reply
    ? `📝 대화 요약 · ${fmtTime(item.replied_at)}`
    : "📝 요약 준비 중… 뮤즈가 정리하고 있어요";
  card.appendChild(title);
  if (item.reply) {
    const body = document.createElement("div");
    body.className = "summary-body";
    body.textContent = item.reply;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "tool";
    btn.textContent = "요약 파일 다운로드";
    btn.addEventListener("click", () =>
      downloadMarkdown(`ai-office-summary-${stamp()}.md`,
        `# AI 회의실 대화 요약\n\n${item.reply}\n`));
    card.append(body, btn,
      replyButton(item, "요약", item.reply.split("\n")[0] || "대화 요약"));
  }
  return card;
}

$("#save-btn").addEventListener("click", () => {
  if (!lastItems.length) { setStatus("저장할 대화가 없습니다."); return; }
  downloadMarkdown(`ai-office-${stamp()}.md`, conversationMarkdown(lastItems));
  setStatus("대화를 마크다운 파일로 저장했어요.");
});

$("#summarize-btn").addEventListener("click", async () => {
  try {
    const data = await api("/api/chat/summarize", { method: "POST", body: "{}" });
    setStatus(data.duplicate
      ? "이미 요약을 준비 중이에요."
      : "뮤즈에게 요약을 요청했어요. 잠시만 기다려주세요.");
    refreshFeed();
  } catch (err) { setStatus(err.message); }
});

$("#clear-btn").addEventListener("click", async () => {
  if (!confirm("화면을 비울까요? 원본은 서버에 그대로 보존되고, 화면에서만 숨겨집니다.\n비운 뒤 새 대화부터 다시 표시돼요.")) return;
  try {
    const data = await api("/api/chat/clear", { method: "POST", body: "{}" });
    lastItems = [];
    clearReplyTarget();
    pendingAttachments = [];
    renderAttachBar();
    await refreshFeed();
    setStatus(`화면을 비웠어요. 이전 대화 ${data.hidden_items ?? 0}건은 서버에 보존돼 있습니다.`);
  } catch (err) { setStatus(err.message); }
});

// ------------------------------------------------------------------ 결론 카드

function approvalText(value) {
  if (value === true) return "필요";
  if (typeof value === "string" && value.trim()) return value;
  return "불필요";
}

function conclList(el, lines) {
  el.innerHTML = "";
  if (!lines.length) {
    const span = document.createElement("span");
    span.className = "brief-empty";
    span.textContent = "없음";
    el.appendChild(span);
    return;
  }
  const ul = document.createElement("ul");
  for (const line of lines) {
    const li = document.createElement("li");
    li.textContent = line;
    ul.appendChild(li);
  }
  el.appendChild(ul);
}

$("#conclusion-toggle").addEventListener("click", () => {
  conclusionExpanded = !conclusionExpanded;
  sessionStorage.setItem("ai-office-conclusion-expanded",
    conclusionExpanded ? "1" : "");
  renderConclusion({ latest_conclusion: lastConclusion, ended_meetings: lastEndedMeetings });
});

let lastConclusion = null;
let lastEndedMeetings = [];

function renderConclusion(data) {
  lastConclusion = data.latest_conclusion || null;
  lastEndedMeetings = data.ended_meetings || [];
  const card = data.latest_conclusion;
  const ended = data.ended_meetings || [];
  const lastEnded = ended[ended.length - 1];
  const missing = !!(lastEnded && lastEnded.conclusion_missing &&
    (!card || card.meeting_id !== lastEnded.meeting_id));
  const section = $("#conclusion");
  section.hidden = !card && !missing;
  // 기본 한 줄 접힘: 대화창을 좁히지 않게. 펼침 선택은 세션에 유지.
  $("#conclusion-grid").hidden = !card || !conclusionExpanded;
  $("#conclusion-toggle").setAttribute("aria-expanded",
    String(!!card && conclusionExpanded));
  $("#conclusion-arrow").textContent =
    card && conclusionExpanded ? "▾" : "▸";
  $("#conclusion-missing").hidden = !missing;
  if (!card) {
    $("#conclusion-approval").hidden = true;
    $("#conclusion-summary").textContent = "";
    $("#conclusion-meta").textContent = "";
    return;
  }
  const needApproval = card.approval_needed === true ||
    (typeof card.approval_needed === "string" && card.approval_needed.trim() !== "");
  $("#conclusion-approval").hidden = !needApproval;
  section.classList.toggle("needs-approval", needApproval);
  $("#conclusion-summary").textContent = conclusionExpanded ? "" :
    snippet((card.decided || [])[0] || (card.held || [])[0] || "", 60);
  $("#conclusion-meta").textContent =
    `${NAMES[card.source] || card.source} · ${fmtTime(card.created_at)}`;
  conclList($("#concl-decided"), card.decided || []);
  conclList($("#concl-held"), card.held || []);
  conclList($("#concl-owners"),
    Object.entries(card.owners || {}).map(([k, v]) => `${k} — ${v}`));
  const approvalEl = $("#concl-approval");
  approvalEl.innerHTML = "";
  const span = document.createElement("span");
  span.className = needApproval ? "approval-yes" : "brief-empty";
  span.textContent = approvalText(card.approval_needed);
  approvalEl.appendChild(span);
}

function conclusionFeedCard(item) {
  const c = item.conclusion || {};
  const card = document.createElement("div");
  card.className = "conclusion-card";
  const title = document.createElement("div");
  title.className = "summary-title";
  title.textContent = `📌 결론 카드 · ${NAMES[item.source] || item.source} · ${fmtTime(item.created_at)}`;
  const body = document.createElement("div");
  body.className = "summary-body";
  body.textContent =
    `결정된 것: ${(c.decided || []).join(" / ") || "없음"}\n` +
    `보류된 것: ${(c.held || []).join(" / ") || "없음"}\n` +
    `담당자: ${Object.entries(c.owners || {}).map(([k, v]) => `${k}=${v}`).join(", ") || "없음"}\n` +
    `대표님 승인 필요: ${approvalText(c.approval_needed)}`;
  card.append(title, body,
    replyButton(item, "결론 카드",
      (c.decided || []).join(" / ") || "결론 카드"));
  return card;
}

// ------------------------------------------------------------------ 안건

const AGENDA_STATUS = { waiting: "대기", active: "진행", done: "완료" };
const AGENDA_NEXT = { waiting: "active", active: "done", done: "waiting" };
const AGENDA_STATUS_ICON = { waiting: "⏳", active: "🔥", done: "✅" };
const AGENDA_ACTION_LABEL = { waiting: "▶ 진행으로", active: "✅ 완료로", done: "⏳ 대기로" };

// 구분(회사/개인/공통) — 배열 순서가 대시보드 섹션 순서
const AGENDA_SCOPES = [
  { key: "company", label: "회사 업무", short: "회사", icon: "🏢", hint: "pcsunup·쇼핑몰·매장" },
  { key: "personal", label: "개인 업무", short: "개인", icon: "👤", hint: "제휴·블로그·경품" },
  { key: "common", label: "공통 업무", short: "공통", icon: "🤝", hint: "회의·교차 검토" },
  { key: "etc", label: "기타 안건", short: "기타", icon: "🗂️", hint: "구분 없이 등록된 안건" },
];

// 담당 비서 — 배열 순서가 담당자 그룹 순서
const AGENDA_OWNERS = [
  { key: "pickle", label: "피클", icon: "🥒", tags: ["피클", "pickle"] },
  { key: "muse", label: "뮤즈", icon: "☁️", tags: ["뮤즈", "뮤즈 졸리", "muse"] },
  { key: "rok", label: "록비서", icon: "⚡", tags: ["록", "록비서", "그록", "그록봇", "rok", "grok"] },
  { key: "click", label: "클릭", icon: "🎈", tags: ["클릭", "click"] },
  { key: "butjjang", label: "붓짱", icon: "🌸", tags: ["붓짱", "butjjang"] },
  { key: "bird", label: "버드", icon: "🐦", tags: ["버드", "bird"] },
  { key: "gemini", label: "제미나이", icon: "💎", tags: ["제미나이", "제미니", "gemini"] },
  { key: "claude", label: "클로드", icon: "🧡", tags: ["클로드", "claude"] },
  { key: "gpt", label: "챗지피티", icon: "🤖", tags: ["챗지피티", "지피티", "gpt", "chatgpt"] },
  { key: "web", label: "대표님", icon: "👑", tags: ["대표님", "대표", "사장님", "승규"] },
];
const AGENDA_SCOPE_TAGS = {
  "회사": "company", "company": "company", "업무": "company",
  "개인": "personal", "personal": "personal",
  "공통": "common", "common": "common", "shared": "common",
};

let agendaFilter = localStorage.getItem("ai-office-agenda-filter") || "all";
let agendaFormScope = localStorage.getItem("ai-office-agenda-scope") || "company";
let agendaFormOwner = localStorage.getItem("ai-office-agenda-owner") || "";

function findAgendaScope(tag) {
  const key = String(tag || "").replace(/\s+/g, "").toLowerCase();
  if (!key) return null;
  if (AGENDA_SCOPE_TAGS[key]) return AGENDA_SCOPE_TAGS[key];
  for (const scope of AGENDA_SCOPES) {
    if (scope.key === "etc") continue;
    if (key === scope.short.toLowerCase() ||
        key === scope.label.replace(/\s+/g, "").toLowerCase()) return scope.key;
  }
  return null;
}

function findAgendaOwner(tag) {
  const key = String(tag || "").replace(/\s+/g, "").toLowerCase();
  if (!key) return null;
  for (const owner of AGENDA_OWNERS) {
    if (owner.tags.some((t) => t.toLowerCase() === key)) return owner.key;
  }
  return null;
}

// "[회사][피클] 할 일" → { scope: "company", owner: "pickle", title: "할 일" }
function parseAgendaTitle(rawTitle) {
  const title = String(rawTitle || "").trim();
  let rest = title, scope = null, owner = null;
  const extraTags = [];
  const tagRe = /^\s*[\[(【]\s*([^\])】]{1,14}?)\s*[\])】]\s*/;
  for (let i = 0; i < 5 && rest; i++) {
    const match = rest.match(tagRe);
    if (!match) break;
    const scopeKey = findAgendaScope(match[1]);
    const ownerKey = findAgendaOwner(match[1]);
    if (!scopeKey && !ownerKey) { // 모르는 꼬리표는 본문 앞에 그대로 남긴다
      extraTags.push(match[1].trim());
      rest = rest.slice(match[0].length);
      continue;
    }
    if (scopeKey && !scope) scope = scopeKey;
    if (ownerKey && !owner) owner = ownerKey;
    rest = rest.slice(match[0].length);
  }
  const body = rest.trim() || title;
  const lead = extraTags.length ? `${extraTags.map((t) => `[${t}]`).join(" ")} ` : "";
  return { scope: scope || "etc", owner, title: lead + body };
}

function mkEl(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// 안건 접기: 모바일은 기본 접힘(대화창 확보), 펼침/접힘 선택은 기기에 유지
function setAgendaCollapsed(collapsed) {
  $("#agenda-body").hidden = collapsed;
  $("#agenda-toggle").setAttribute("aria-expanded", String(!collapsed));
  $("#agenda-arrow").textContent = collapsed ? "▸" : "▾";
}
$("#agenda-toggle").addEventListener("click", () => {
  const collapsed = !$("#agenda-body").hidden;
  setAgendaCollapsed(collapsed);
  localStorage.setItem("ai-office-agenda-collapsed", collapsed ? "1" : "0");
});
const agendaPref = localStorage.getItem("ai-office-agenda-collapsed");
if (agendaPref === "1" ||
    (agendaPref === null &&
     window.matchMedia("(max-width: 640px)").matches)) {
  setAgendaCollapsed(true);
}

function agendaStatusChip(status) {
  const chip = mkEl("span", `agenda-status ${status}`);
  chip.textContent = `${AGENDA_STATUS_ICON[status] || ""} ${AGENDA_STATUS[status] || status}`.trim();
  return chip;
}

function agendaCard(item) {
  const raw = item.raw;
  const card = mkEl("article", `agenda-card status-${raw.status}` +
    (raw.id === selectedAgendaId ? " selected" : ""));
  const top = mkEl("div", "agenda-card-top");
  const title = mkEl("h3", "agenda-title", item.title);
  title.title = raw.title;
  top.append(title, agendaStatusChip(raw.status));

  const actions = mkEl("div", "agenda-card-actions");
  const pick = mkEl("button", "tool agenda-pick",
    raw.id === selectedAgendaId ? "✓ 선택됨" : "🗣️ 이 안건으로 회의");
  pick.type = "button";
  pick.disabled = raw.status === "done";
  pick.addEventListener("click", () => {
    selectedAgendaId = raw.id === selectedAgendaId ? null : raw.id;
    renderAgendas(lastAgendas);
    if (selectedAgendaId) $("#input").focus();
  });

  const cycle = mkEl("button", "tool agenda-cycle",
    AGENDA_ACTION_LABEL[raw.status] || "상태 바꾸기");
  cycle.type = "button";
  cycle.addEventListener("click", async () => {
    try {
      const data = await api("/api/chat/agenda/status", {
        method: "POST",
        body: JSON.stringify({ id: raw.id, status: AGENDA_NEXT[raw.status] }),
      });
      renderAgendas(data.agendas || []);
    } catch (err) { setStatus(err.message); }
  });

  actions.append(pick, cycle);
  card.append(top, actions);
  return card;
}

function agendaSection(scope, items) {
  const section = mkEl("section", `agenda-group agenda-group-${scope.key}`);
  const head = mkEl("div", "agenda-group-head");
  head.append(
    mkEl("span", "g-icon", scope.icon),
    mkEl("span", "g-label", scope.label),
    mkEl("span", "g-hint", scope.hint || ""),
    mkEl("span", "g-count", `${items.length}건`));

  const body = mkEl("div", "agenda-group-body");
  const byOwner = new Map();
  for (const item of items) {
    const key = item.owner || "";
    if (!byOwner.has(key)) byOwner.set(key, []);
    byOwner.get(key).push(item);
  }
  const order = [...AGENDA_OWNERS.map((o) => o.key), ""];
  const keys = [...byOwner.keys()].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  for (const key of keys) {
    const owner = AGENDA_OWNERS.find((o) => o.key === key);
    const group = mkEl("div", "agenda-owner");
    const chip = mkEl("div", `agenda-owner-chip ${owner ? owner.key : "none"}`);
    chip.append(
      mkEl("span", "o-icon", owner ? owner.icon : "🙋"),
      mkEl("span", "o-name", owner ? owner.label : "담당 미지정"),
      mkEl("span", "o-count", `${byOwner.get(key).length}`));
    const cards = mkEl("div", "agenda-cards");
    byOwner.get(key).forEach((item) => cards.appendChild(agendaCard(item)));
    group.append(chip, cards);
    body.appendChild(group);
  }
  section.append(head, body);
  return section;
}

function renderAgendas(agendas) {
  lastAgendas = agendas;
  if (selectedAgendaId &&
      !agendas.some((a) => a.id === selectedAgendaId && a.status !== "done")) {
    selectedAgendaId = null;
  }
  const parsed = agendas.map((a) => ({ raw: a, ...parseAgendaTitle(a.title) }));
  const counts = { all: parsed.length, company: 0, personal: 0, common: 0, etc: 0 };
  const statusCounts = { waiting: 0, active: 0, done: 0 };
  for (const item of parsed) {
    counts[item.scope] = (counts[item.scope] || 0) + 1;
    if (statusCounts[item.raw.status] !== undefined) statusCounts[item.raw.status] += 1;
  }
  $("#agenda-count").textContent = parsed.length ? `${parsed.length}건` : "";
  const summary = $("#agenda-summary");
  if (summary) {
    summary.textContent = parsed.length
      ? `🔥 진행 ${statusCounts.active} · ⏳ 대기 ${statusCounts.waiting} · ✅ 완료 ${statusCounts.done}`
      : "";
  }

  $$("#agenda-filters .agenda-tab").forEach((tab) => {
    const scopeKey = tab.dataset.scope;
    const count = counts[scopeKey] || 0;
    const countEl = tab.querySelector(".cnt");
    if (countEl) countEl.textContent = count ? String(count) : "";
    const on = scopeKey === agendaFilter;
    tab.classList.toggle("on", on);
    tab.classList.toggle("is-empty", count === 0);
    tab.setAttribute("aria-selected", String(on));
  });

  const wrap = $("#agenda-groups");
  wrap.innerHTML = "";
  if (!parsed.length) {
    wrap.appendChild(mkEl("p", "agenda-empty",
      "아직 등록된 안건이 없어요. 아래에서 회사·개인 안건을 추가해 보세요."));
  } else {
    const scopes = agendaFilter === "all"
      ? AGENDA_SCOPES
      : AGENDA_SCOPES.filter((s) => s.key === agendaFilter);
    let rendered = 0;
    for (const scope of scopes) {
      const items = parsed.filter((p) => p.scope === scope.key);
      if (!items.length) continue;
      wrap.appendChild(agendaSection(scope, items));
      rendered += items.length;
    }
    if (!rendered) {
      wrap.appendChild(mkEl("p", "agenda-empty", "이 구분에 등록된 안건이 아직 없어요."));
    }
  }

  const selected = parsed.find((p) => p.raw.id === selectedAgendaId);
  const label = $("#agenda-selected");
  label.hidden = !selected;
  label.textContent = selected ? `선택한 안건: ${selected.title}` : "";
}

$$("#agenda-filters .agenda-tab").forEach((tab) =>
  tab.addEventListener("click", () => {
    agendaFilter = tab.dataset.scope || "all";
    localStorage.setItem("ai-office-agenda-filter", agendaFilter);
    renderAgendas(lastAgendas);
  }));

// 새 안건 입력: 구분(회사/개인/공통)과 담당을 고르면 제목 앞에 꼬리표가 붙는다
function syncAgendaForm() {
  $$("#agenda-scope-picker .scope-chip").forEach((chip) => {
    const on = chip.dataset.scope === agendaFormScope;
    chip.classList.toggle("on", on);
    chip.setAttribute("aria-pressed", String(on));
  });
  const select = $("#agenda-owner-select");
  // 고를 수 있는 담당 목록에서 빠진 비서(예: 록비서)가 저장값에 남아 있으면 비운다
  if (select && agendaFormOwner &&
      ![...select.options].some((o) => o.value === agendaFormOwner)) {
    agendaFormOwner = "";
    localStorage.removeItem("ai-office-agenda-owner");
  }
  if (select) select.value = agendaFormOwner;
}

$$("#agenda-scope-picker .scope-chip").forEach((chip) =>
  chip.addEventListener("click", () => {
    agendaFormScope = chip.dataset.scope || "company";
    localStorage.setItem("ai-office-agenda-scope", agendaFormScope);
    syncAgendaForm();
  }));

const agendaOwnerSelect = $("#agenda-owner-select");
if (agendaOwnerSelect) {
  agendaOwnerSelect.addEventListener("change", (event) => {
    agendaFormOwner = event.target.value;
    localStorage.setItem("ai-office-agenda-owner", agendaFormOwner);
  });
}
syncAgendaForm();

$("#agenda-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = $("#agenda-input");
  const bare = input.value.trim();
  if (!bare) return;
  const scope = AGENDA_SCOPES.find((s) => s.key === agendaFormScope) || AGENDA_SCOPES[0];
  const owner = AGENDA_OWNERS.find((o) => o.key === agendaFormOwner);
  let prefix = "";
  if (scope.key !== "etc") prefix += `[${scope.short}]`;
  if (owner) prefix += `[${owner.label}]`;
  const title = (!prefix || /^[\[(【]/.test(bare)) ? bare : `${prefix} ${bare}`;
  try {
    const data = await api("/api/chat/agenda", {
      method: "POST", body: JSON.stringify({ title: title.slice(0, 300) }),
    });
    input.value = "";
    if (agendaFilter !== "all" && agendaFilter !== scope.key) {
      agendaFilter = scope.key;
      localStorage.setItem("ai-office-agenda-filter", agendaFilter);
    }
    renderAgendas(data.agendas || []);
    setStatus(`${scope.icon} ${scope.label}${owner ? ` · ${owner.icon} ${owner.label}` : ""} 안건을 추가했어요.`);
  } catch (err) { setStatus(err.message); }
});

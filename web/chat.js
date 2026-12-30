"use strict";

const chatPanel = $("#chat"),
  transcript = $("#conversation"),
  inputChat = $("#message"),
  excerpt = $("#page-excerpt"),
  sendButton = $("#send");
const destinations = {
  overview: ["home"],
  attention: ["attention"],
  projects: ["projects"],
  guardian: ["guard"],
  prs: ["engineering", "All PRs"],
  open_prs: ["engineering", "Active"],
  tickets: ["engineering", "Plane"],
  checks: ["engineering", "Verification"],
  experiments: ["research", "Experiments"],
  decisions: ["decision"],
  reports: ["report", "Reports"],
  artifacts: ["report", "Artifacts"],
  results: ["report", "Agent results"],
  spending: ["expense"],
  connections: ["settings"],
};

let pendingChat,
  historyChat = [];
try {
  const saved = JSON.parse(sessionStorage.getItem("lia-chat") || "[]");
  if (Array.isArray(saved)) historyChat = saved.slice(-20);
} catch {
  // Tab storage may be disabled.
}
function saveChat() {
  try {
    sessionStorage.setItem("lia-chat", JSON.stringify(historyChat));
  } catch {
    // The current conversation still works in memory.
  }
}

function attachView(include) {
  excerpt.hidden = !include;
  excerpt.value = include
    ? (modal.open ? modal : $("#content")).innerText.trim().slice(0, 3000)
    : "";
  $("#attach").innerHTML = include ? icon("x") + "Remove view" : icon("plus") + "Add current view";
}

function openChat() {
  if (!pendingChat && !inputChat.value) attachView(modal.open);
  chatPanel.showModal();
  inputChat.focus();
  transcript.scrollTop = historyChat.length ? transcript.scrollHeight : 0;
}

function suggestedAction(answer) {
  const { action: choice, target, project, notes } = answer;
  if (Object.hasOwn(destinations, choice)) {
    const [section, tab] = destinations[choice];
    return {
      label:
        "Open " +
        (tab === "Active" ? "active PRs" : tab || pages[section][0]) +
        (target ? " · " + target : ""),
      run() {
        listStates.delete(section + "/" + (tab || ""));
        go(section, tab);
        const searchBox = $(".find input");
        if (searchBox) {
          searchBox.value = target;
          searchBox.dispatchEvent(new Event("input", { bubbles: true }));
        }
      },
    };
  }
  if (!choice.startsWith("new_")) return;
  const kind = choice.slice(4);
  if (!Object.hasOwn(kinds, kind)) return;
  const draft = { title: target, project, notes };
  if (kind === "report") Object.assign(draft, { notes: "", evidence: notes });
  if (kind === "expense") Object.assign(draft, { agent: answer.provider, amount: answer.amount });
  if (kind === "verification") draft.status = "Reported";
  return {
    label: "Review " + kinds[kind][0].toLowerCase(),
    run: () => edit(kind, draft).catch(warn),
  };
}

function bubble(text, cls) {
  const node = document.createElement("div");
  node.className = cls;
  node.textContent = text;
  transcript.append(node);
  transcript.scrollTop = transcript.scrollHeight;
  return node;
}

function answerBubble(answer) {
  const node = bubble(answer.reply, "response");
  const suggestion = suggestedAction(answer);
  if (suggestion) {
    const button = document.createElement("button");
    button.className = "btn";
    button.textContent = suggestion.label;
    button.insertAdjacentHTML("beforeend", icon("arrow-right"));
    button.onclick = () => {
      chatPanel.close();
      suggestion.run();
    };
    node.append(button);
  }
  transcript.scrollTop = transcript.scrollHeight;
}

function showConversation() {
  transcript.innerHTML = "";
  if (!historyChat.length) {
    transcript.innerHTML = `<div class="welcome">
      <img src="/lia.svg" width="60" alt="">
      <h3>What can I help with?</h3>
      <p>Search your workspace, ask about a view or draft a record to review.</p>
      <button class="btn">Show my open pull requests</button>
      <button class="btn">What needs attention on this page?</button>
      <button class="btn">Draft a decision about…</button>
    </div>`;
    transcript.querySelectorAll("button").forEach((button, i) => {
      button.onclick = () => {
        if (i === 1 && excerpt.hidden) attachView(true);
        inputChat.value = button.textContent.replace("…", " ");
        inputChat.focus();
      };
    });
  }
  for (const { message, answer } of historyChat) {
    bubble(message, "question");
    answerBubble(answer);
  }
}

async function sendChat() {
  if (pendingChat) {
    await api("chat/stop", { id: pendingChat }).catch(
      () => ($("#chat-error").textContent = "Unable to stop the request."),
    );
    return;
  }
  const message = inputChat.value.trim();
  if (!message) return inputChat.focus();
  const id = crypto.randomUUID();
  pendingChat = id;
  $("#chat-error").textContent = "";
  transcript.querySelector(".welcome")?.remove();
  const question = bubble(message, "question");
  const status = bubble("Lia is thinking…", "waiting");
  const history = historyChat
    .slice(-4)
    .map((t) => [t.message.slice(0, 1200), t.answer.reply.slice(0, 1200)]);
  inputChat.value = "";
  inputChat.disabled = excerpt.disabled = $("#attach").disabled = $("#new-chat").disabled = true;
  sendButton.textContent = "Stop";
  try {
    const answer = await api("chat", { id, message, history, context: excerpt.value });
    status.remove();
    historyChat.push({ message, answer });
    historyChat = historyChat.slice(-20);
    saveChat();
    answerBubble(answer);
    attachView(false);
  } catch (e) {
    status.remove();
    question.remove();
    inputChat.value = message;
    $("#chat-error").textContent = e.message;
  } finally {
    pendingChat = null;
    inputChat.disabled = excerpt.disabled = $("#attach").disabled = $("#new-chat").disabled = false;
    sendButton.textContent = "Send";
    if (chatPanel.open) inputChat.focus();
  }
}

$("#attach").onclick = () => attachView(excerpt.hidden);
$("#close-chat").innerHTML = icon("x");
$("#close-chat").onclick = () => chatPanel.close();
$("#new-chat").onclick = () => {
  if (
    (historyChat.length || inputChat.value) &&
    !confirm("Clear this conversation and start a new chat?")
  )
    return;
  historyChat = [];
  saveChat();
  inputChat.value = "";
  $("#chat-error").textContent = "";
  attachView(false);
  showConversation();
  inputChat.focus();
};
sendButton.onclick = sendChat;
inputChat.onkeydown = (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.altKey && !e.isComposing) {
    e.preventDefault();
    if (!e.repeat) sendChat();
  }
};
showConversation();

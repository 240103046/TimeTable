// static/js/scheduling/schedule.js
let scheduleData = { days: [], time_slots: [], cells: [], conflicts: [] };
let roomsCache = [];
let currentMoveEntry = null;
let scheduleIsAdmin = false;
let draggingEntryId = null;
let pendingSwap = null;
let scheduleGroupsCache = [];
let currentProgramFilter = "all";
let currentViewMode = "weekly";
let currentDayFilter = "Mon";
let currentRequestEntryId = null;
let autoScrollTimer = null;
let currentTeacherFilter = "all";
let forceTableLayout = false;
let allRequests = [];
const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function getProgramForGroup(groupCode) {
  if (!groupCode) return null;
  const baseCode = groupCode.split("-")[0] + "-" + groupCode.split("-")[1] + "-" + groupCode.split("-")[2];
  const g = scheduleGroupsCache.find(x => x.group_code === baseCode);
  return g ? g.program : null;
}

async function refreshGrid() {
  const res = await apiFetch(API + "/conflicts/grid", { headers: { "Authorization": "Bearer " + getToken() } });
  if (!res.ok) { console.error("Failed to load grid"); return; }
  scheduleData = await res.json();

  const statusBadge = document.getElementById("publishStatus");
  const publishBtn = document.getElementById("publishBtn");

  if (scheduleIsAdmin) {
      publishBtn.style.display = "inline-flex";
      if (scheduleData.published) {
          publishBtn.style.display = "none";
          statusBadge.style.display = "inline-block";
          statusBadge.className = "badge badge-published";
          statusBadge.textContent = "Published";
      } else {
          statusBadge.style.display = "inline-block";
          statusBadge.className = "badge badge-draft";
          statusBadge.textContent = "Draft (Unpublished)";
      }
      // ★ 加载侧边栏请求
      loadChangeRequests();
      document.getElementById("regenerateLink").style.display = "inline-flex";
      document.getElementById("approveBtn").style.display =
          (scheduleData.published || scheduleData.approved) ? "none" : "inline-flex";
      if (!scheduleData.published && scheduleData.approved) statusBadge.textContent = "Approved (Unpublished)";
      document.getElementById("teacherFilterWrapper").style.display = "";
      document.getElementById("emptyText").style.display = scheduleData.total_entries ? "none" : "block";
      fillTeacherFilter();
  } else {
      publishBtn.style.display = "none";
  }

  renderScheduleGrid();
  renderConflicts();
  updateBanner();
}

async function rescanConflicts() {
  await refreshGrid();
}

async function publishTimetable() {
    const ok = await showConfirm("Publish Timetable", "Are you sure you want to publish this timetable? Students and teachers will be able to see it immediately.", "Publish");
    if (!ok) return;

    const res = await apiFetch(API + "/conflicts/publish", {
        method: "POST",
        headers: { "Authorization": "Bearer " + getToken() }
    });
    const data = await res.json();

    if (!res.ok) {
        showNotice(data.detail || "Publish failed.", "error");
        return;
    }

    showNotice("Timetable published successfully!", "success");
    await refreshGrid();
}

async function approveDraft() {
    const res = await apiFetch(API + "/conflicts/approve", {
        method: "POST",
        headers: { "Authorization": "Bearer " + getToken() }
    });
    if (!res.ok) return;
    showNotice("Draft approved. You can publish it now.", "success");
    await refreshGrid();
}

function fillTeacherFilter() {
    const select = document.getElementById("teacherFilter");
    const names = [...new Set(scheduleData.cells.flatMap(c => c.entries.map(e => e.teacher_name)).filter(Boolean))].sort();
    if (!names.includes(currentTeacherFilter)) currentTeacherFilter = "all";
    select.innerHTML = `<option value="all">All Teachers</option>` +
        names.map(n => `<option value="${escapeHTML(n)}">${escapeHTML(n)}</option>`).join("");
    select.value = currentTeacherFilter;
}

function saveViewPreference() {
    localStorage.setItem("scheduleView", currentViewMode);
}

function restoreViewPreference() {
    const today = WEEKDAY_NAMES[new Date().getDay()];
    currentDayFilter = ["Sat", "Sun"].includes(today) ? "Mon" : today;
    currentViewMode = localStorage.getItem("scheduleView") === "daily" ? "daily" : "weekly";
    document.getElementById("viewModeSelect").value = currentViewMode;
    document.getElementById("dailyDaySelect").value = currentDayFilter;
    document.getElementById("dailyDaySelect").style.display = currentViewMode === "daily" ? "inline-block" : "none";
}

function findNextClass() {
    const now = new Date();
    const today = WEEKDAY_NAMES[now.getDay()];
    const clock = String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0");
    return scheduleData.cells
        .filter(c => c.day === today && c.time_slot.split("-")[0] > clock && c.entries.some(e => e.session_type !== "faculty_booking"))
        .sort((a, b) => a.time_slot.localeCompare(b.time_slot))[0] || null;
}

function showNextClass(next) {
    const text = document.getElementById("nextClassText");
    text.style.display = (!scheduleIsAdmin && next) ? "block" : "none";
    if (!next) return;
    const entry = next.entries.find(e => e.session_type !== "faculty_booking");
    text.textContent = `Next class today: ${entry.course_code} at ${next.time_slot}, room ${entry.room_code}`;
}

// Phones get a day-by-day list instead of the wide grid.
function renderMobileList() {
    const table = document.getElementById("gridTable");
    const list = document.getElementById("mobileList");
    const useList = !forceTableLayout && !scheduleIsAdmin && window.matchMedia("(max-width: 768px)").matches;
    table.style.display = useList ? "none" : "";
    list.innerHTML = "";
    if (!useList) return;

    const headings = [...table.querySelectorAll("thead th")].slice(1).map(th => th.textContent);
    headings.forEach(day => {
        const cards = [...table.querySelectorAll(`td[data-day="${day}"]`)].flatMap(td =>
            [...td.querySelectorAll(".entry-card")].map(card => ({ slot: td.dataset.slot, card })));
        const title = document.createElement("h4");
        title.textContent = day;
        list.appendChild(title);
        if (!cards.length) list.appendChild(document.createTextNode("No classes"));
        cards.forEach(({ slot, card }) => {
            const time = document.createElement("div");
            time.className = "meta";
            time.textContent = slot;
            const copy = card.cloneNode(true);
            copy.prepend(time);
            list.appendChild(copy);
        });
    });
}

function exportExcel() {
    if (typeof XLSX === "undefined") {
        showNotice("Export library failed to load. Please check your internet connection and refresh.", "error");
        return;
    }
    const rows = [...document.querySelectorAll("#gridTable td[data-day] .entry-card")].map(card => {
        const id = Number(card.dataset.entryId);
        const { day, slot } = card.closest("td").dataset;
        const e = scheduleData.cells.find(c => c.day === day && c.time_slot === slot).entries.find(x => x.id === id);
        return [day, slot, e.course_code || "RESERVED", e.course_name || "", e.session_type,
                e.room_code || "", e.teacher_name || "", e.target_groups || ""];
    });
    if (!rows.length) { showNotice("No classes to export.", "info"); return; }
    rows.sort((a, b) => scheduleData.days.indexOf(a[0]) - scheduleData.days.indexOf(b[0]) || a[1].localeCompare(b[1]));
    const sheet = XLSX.utils.aoa_to_sheet([["Day", "Time", "Code", "Course", "Type", "Room", "Teacher", "Group"], ...rows]);
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, "Timetable");
    XLSX.writeFile(book, `Timetable_${new Date().toISOString().split("T")[0]}.xlsx`);
}

function onViewModeChange() {
    currentViewMode = document.getElementById("viewModeSelect").value;
    saveViewPreference();
    document.getElementById("dailyDaySelect").style.display = currentViewMode === "daily" ? "inline-block" : "none";
    renderScheduleGrid();
}

function onDailyDayChange() {
    currentDayFilter = document.getElementById("dailyDaySelect").value;
    renderScheduleGrid();
}

async function initSchedulePage() {
  const summaryEl = document.getElementById("summaryText");
  if (!summaryEl) return;
  const gridTable = document.getElementById("gridTable");
  if (!gridTable) return;

  const token = getToken();
  if (!token) { window.location.href = "/login.html"; return; }

  const meRes = await apiFetch(API + "/auth/me", { headers: { "Authorization": "Bearer " + token } });
  if (!meRes.ok) { localStorage.clear(); window.location.href = "/login.html"; return; }
  const me = await meRes.json();
  scheduleIsAdmin = me.roles.includes("admin");
  const isTeacher = me.roles.includes("teacher");

  if (!scheduleIsAdmin) {
      const refreshBtn = document.getElementById("refreshBtn");
      const rescanBtn = document.getElementById("rescanBtn");
      const summaryText = document.getElementById("summaryText");
      const conflictsPanel = document.getElementById("conflictsPanel");

      if (refreshBtn) refreshBtn.style.display = "none";
      if (rescanBtn) rescanBtn.style.display = "none";
      if (summaryText) summaryText.style.display = "none";
      if (conflictsPanel) conflictsPanel.style.display = "none";

      if (!isTeacher) {
          const progFilter = document.getElementById("programFilterWrapper");
          if (progFilter) progFilter.style.display = "none";
      }
  }
  // ★ 默认收起侧边请求面板
  if (!scheduleIsAdmin) {
      document.getElementById("reqTitle").textContent = "My Requests";
      document.getElementById("reqToggleBtn").firstElementChild.nextSibling.textContent = " My Requests ";
      document.getElementById("reqBadge").style.display = "none";
  } else {
      document.getElementById("reqFilters").style.display = "flex";
  }
  toggleRequestPanel(false);
  restoreViewPreference();
  window.matchMedia("(max-width: 768px)").addEventListener("change", renderScheduleGrid);

  const roomsRes = await apiFetch(API + "/rooms", { headers: { "Authorization": "Bearer " + token } });
  if (roomsRes.ok) roomsCache = await roomsRes.json();

  const groupsRes = await apiFetch(API + "/student-groups", { headers: { "Authorization": "Bearer " + token } });
  if (groupsRes.ok) scheduleGroupsCache = await groupsRes.json();

  try {
    const progRes = await apiFetch(API + "/programs", { headers: { "Authorization": "Bearer " + token } });
    if (progRes.ok) {
      const progs = await progRes.json();
      const sel = document.getElementById("programFilter");
      if (sel) {
        let opts = `<option value="all">All Programs</option>`;
        progs.forEach(p => { opts += `<option value="${p.program_name}">${p.program_name}</option>`; });
        sel.innerHTML = opts;
      }
    }
  } catch (e) { console.error("Failed to load programs", e); }

  const daySel = document.getElementById("moveDay");
  const slotSel = document.getElementById("moveSlot");
  daySel.innerHTML = ["Mon", "Tue", "Wed", "Thu", "Fri"].map(d => `<option value="${d}">${d}</option>`).join("");

  const slotsRes = await apiFetch(API + "/time-slots/active", { headers: { "Authorization": "Bearer " + token } });
  const slots = slotsRes.ok ? await slotsRes.json() : [];
  slotSel.innerHTML = slots.map(s => `<option value="${s}">${s}</option>`).join("");

  document.getElementById("moveRoom").innerHTML = roomsCache.map(r => `<option value="${r.id}">${r.building} · ${r.room_code} (cap ${r.capacity})</option>`).join("");

  await refreshGrid();

  checkUserNotifications();
}

function onScheduleFilterChange() {
  const sel = document.getElementById("programFilter");
  if (sel) currentProgramFilter = sel.value;
  currentTeacherFilter = document.getElementById("teacherFilter").value;
  renderScheduleGrid();
}

let currentRevokeEntryId = null;

function handleCardClick(e, entryId, day, slot) {
    if (scheduleIsAdmin) {
        if (e.session_type === "faculty_booking") {
            currentRevokeEntryId = entryId;
            document.getElementById("revokeLabel").textContent = `Teacher: ${e.teacher_name} | Room: ${e.room_code} (${day} ${slot})`;
            document.getElementById("revokeReason").value = "";
            clearFieldError("revokeReason");
            document.getElementById("revokeModal").style.display = "flex";
        } else {
            openMoveModal(entryId, e.course_code, day, slot);
        }
    } else {
        openDetailsModal(entryId, e.course_code, e.course_name, e.session_type, day, slot, e.room_code, e.teacher_name, e.target_groups);
    }
}

function closeRevokeModal() {
    currentRevokeEntryId = null;
    document.getElementById("revokeModal").style.display = "none";
}

async function submitRevoke() {
    if (!validateRequired(document.getElementById("revokeModal"))) return;
    const reason = document.getElementById("revokeReason").value.trim();

    const res = await apiFetch(API + "/rooms/revoke-booking", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": "Bearer " + getToken() },
        body: JSON.stringify({ entry_id: currentRevokeEntryId, reason })
    });

    const data = await res.json();
    if (!res.ok) {
        showNotice(data.detail || "Failed to revoke.", "error");
        return;
    }

    closeRevokeModal();
    showNotice("Booking revoked. Room is now free.", "success");
    await refreshGrid();
}

function renderScheduleGrid() {
  const table = document.getElementById("gridTable");
  const { days, time_slots, cells } = scheduleData;

  let renderDays = days;
  if (currentViewMode === "daily") {
      renderDays = [currentDayFilter];
      table.style.maxWidth = "600px";
  } else {
      table.style.maxWidth = "1200px";
  }

  const next = scheduleIsAdmin ? null : findNextClass();
  let html = "<thead><tr><th>Time</th>";
  renderDays.forEach(d => html += `<th>${d}</th>`);
  html += "</tr></thead><tbody>";

  time_slots.forEach(slot => {
    html += `<tr><td class="slot-label">${slot}</td>`;
    renderDays.forEach(day => {
      const cell = cells.find(c => c.day === day && c.time_slot === slot);
      let entries = cell ? cell.entries : [];

      if (currentProgramFilter !== "all") {
        entries = entries.filter(e => {
          const prog = getProgramForGroup(e.target_groups);
          return prog === currentProgramFilter;
        });
      }

      if (currentTeacherFilter !== "all") {
        entries = entries.filter(e => e.teacher_name === currentTeacherFilter);
      }

      entries = [...entries].sort((a, b) => a.id - b.id);

      html += `<td data-day="${day}" data-slot="${slot}"
             ondragover="onCellDragOver(event, '${day}', '${slot}')"
             ondragleave="onCellDragLeave(event)"
             ondrop="onCellDrop(event, '${day}', '${slot}')">`;

      if (entries.length === 0) {
        html += `<span style="color:#d1d5db;font-size:11px;">—</span>`;
      } else {
        entries.forEach(e => {
          let cls = e.has_conflict ? "conflict-error" : "";
          if (e.session_type === "faculty_booking") cls += " bg-emerald-50 border-emerald-300";
          if (next && next.day === day && next.time_slot === slot) cls += " next-entry";

          const entryJson = escapeHTML(JSON.stringify(e)).replace(/'/g, "&#39;");
          const hoverEvents = scheduleIsAdmin ? `onmouseenter="showEntryTooltip(event, ${e.id})" onmouseleave="hideTooltip()"` : '';

          let cardBody = '';
          if (e.session_type === "faculty_booking") {
              cardBody = `
                <div class="course" style="color:#065f46;">RESERVED</div>
                <div class="meta" style="font-size:11px; color:#047857; font-weight:bold;">${escapeHTML(e.teacher_name)}</div>
                <div class="meta">${escapeHTML(e.room_code)}</div>
              `;
          } else {
              cardBody = `
                <div class="course">${escapeHTML(e.course_code)} <span class="type">${escapeHTML(e.session_type)}</span></div>
                <div class="meta" style="font-size:11px; color:#4b5563; margin-bottom:3px; white-space: normal; word-wrap: break-word; line-height: 1.2;">
                  ${escapeHTML(e.course_name || '')}
                </div>
                <div class="meta">${escapeHTML(e.room_code)} · ${escapeHTML(e.teacher_name || "-")}</div>
                <div class="meta" style="font-size:10px;color:#888;">${escapeHTML(e.target_groups || "")}</div>
              `;
          }

          html += `
            <div class="entry-card ${cls}" data-entry-id="${e.id}"
                 draggable="${scheduleIsAdmin}"
                 ondragstart="onDragStart(event, ${e.id})"
                 ondragend="onDragEnd(event)"
                 onclick='handleCardClick(${entryJson}, ${e.id}, "${day}", "${slot}")'
                 ${hoverEvents}>
               <span class="alert-icon">${e.has_conflict ? "⚠" : ""}</span>
               ${cardBody}
            </div>
          `;
        });
      }
      html += `</td>`;
    });
    html += "</tr>";
  });
  html += "</tbody>";
  table.innerHTML = html;
  renderMobileList();
  showNextClass(next);

  const wrapper = document.getElementById("gridWrapper");
  let overlay = document.getElementById("notPublishedOverlay");

  if (!scheduleIsAdmin && !scheduleData.published) {
      if (!overlay) {
          overlay = document.createElement("div");
          overlay.id = "notPublishedOverlay";
          overlay.className = "not-published-overlay";
          overlay.innerHTML = `<span class="material-symbols-outlined" style="font-size:32px;">lock</span><div>Timetable Not Published</div><div class="sub">The administrator is still reviewing the schedule.</div>`;          wrapper.appendChild(overlay);
      }
  } else {
      if (overlay) overlay.remove();
  }

  const errors = scheduleData.error_count || 0;
  const warnings = scheduleData.warning_count || 0;
  const total = scheduleData.total_entries || 0;
  document.getElementById("summaryText").textContent = `${total} sessions · ${errors} error(s) · ${warnings} warning(s)` +
      (scheduleData.score === undefined ? "" : ` · score ${scheduleData.score}${scheduleData.valid ? "" : " (invalid timetable)"}`);
}

function updateBanner() {
  const banner = document.getElementById("alertBanner");
  const errors = scheduleData.error_count || 0;
  const warnings = scheduleData.warning_count || 0;

  if (errors > 0) {
    banner.className = "show error";
    banner.innerHTML = `<span class="count">${errors}</span><span>hard-constraint conflict(s) detected. Click any red session for details.</span>`;
  } else if (warnings > 0) {
    banner.className = "show warning";
    banner.innerHTML = `<span class="count">${warnings}</span><span>warning(s) detected. Review the reported issues before approval.</span>`;
  } else {
    banner.className = "show success";
    banner.innerHTML = `No conflicts detected by the current checks. Review coverage and preferences separately.`;
  }
}

function renderConflicts() {
  const box = document.getElementById("conflictList");
  const conflicts = scheduleData.conflicts || [];

  if (conflicts.length === 0) {
    box.innerHTML = `<p style="font-size:13px;color:#888;">No conflicts detected.</p>`;
    return;
  }

  box.innerHTML = conflicts.map(c => `
    <div class="conflict-item ${c.severity}">
      <b>${escapeHTML(c.message)}</b>
      ${c.details.courses ? `Courses involved: ${escapeHTML(c.details.courses.join(", "))}` : c.details.course ? `Course: ${escapeHTML(c.details.course)}` : ""}
      ${c.details.excess ? ` · Over capacity by ${c.details.excess} students` : ""}
    </div>
  `).join("");
}

function openMoveModal(entryId, courseCode, day, slot) {
  if (!scheduleIsAdmin) return;
  currentMoveEntry = entryId;
  document.getElementById("moveEntryLabel").textContent = `${courseCode} (entry #${entryId})`;
  document.getElementById("moveDay").value = day;
  document.getElementById("moveSlot").value = slot;
  document.getElementById("moveModal").classList.add("open");
}

function closeMoveModal() {
  currentMoveEntry = null;
  document.getElementById("moveModal").classList.remove("open");
}

async function submitMove() {
  if (!currentMoveEntry) return;
  const day = document.getElementById("moveDay").value;
  const time_slot = document.getElementById("moveSlot").value;
  const room_id = parseInt(document.getElementById("moveRoom").value, 10);
  const res = await apiFetch(API + "/conflicts/entries/" + currentMoveEntry, {
    method: "PUT",
    headers: { "Content-Type": "application/json", "Authorization": "Bearer " + getToken() },
    body: JSON.stringify({ day, time_slot, room_id }),
  });
  const data = await res.json();

  if (!res.ok) {
      showNotice(data.detail || "Move failed.", "error");
      return;
  }
  closeMoveModal();
  await refreshGrid();
}

function onDragStart(evt, entryId) {
  if (!scheduleIsAdmin) { evt.preventDefault(); return; }
  draggingEntryId = entryId;
  evt.dataTransfer.effectAllowed = "move";
  evt.dataTransfer.setData("text/plain", String(entryId));
  evt.currentTarget.classList.add("dragging");
}

function onDragEnd(evt) {
  stopAutoScroll();
  evt.currentTarget.classList.remove("dragging");
  document.querySelectorAll("td.drop-target, td.drop-target-occupied, td.drop-invalid")
    .forEach(td => td.classList.remove("drop-target", "drop-target-occupied", "drop-invalid"));
  draggingEntryId = null;
}

function onCellDragOver(evt, day, slot) {
  if (!draggingEntryId) return;
  evt.preventDefault();
  const td = evt.currentTarget;
  document.querySelectorAll("td.drop-target, td.drop-target-occupied, td.drop-invalid").forEach(el => el.classList.remove("drop-target", "drop-target-occupied", "drop-invalid"));

  const cell = scheduleData.cells.find(c => c.day === day && c.time_slot === slot);
  const entries = (cell && cell.entries) || [];

  let draggedEntry = null;
  for (const c of scheduleData.cells) {
    const found = c.entries.find(e => e.id === draggingEntryId);
    if (found) { draggedEntry = found; break; }
  }

  const hasSameGroup = draggedEntry && entries.some(e => e.target_groups === draggedEntry.target_groups);
  if (hasSameGroup) {
    td.classList.add("drop-target-occupied");
  } else {
    td.classList.add("drop-target");
  }
  evt.dataTransfer.dropEffect = "move";
}

function onCellDragLeave(evt) {
  evt.currentTarget.classList.remove("drop-target", "drop-target-occupied", "drop-invalid");
}

async function onCellDrop(evt, day, slot) {
  evt.preventDefault();
  stopAutoScroll();
  const draggedId = draggingEntryId;
  if (!draggedId) return;

  const td = evt.currentTarget;
  td.classList.remove("drop-target", "drop-target-occupied", "drop-invalid");

  let draggedEntry = null;
  for (const c of scheduleData.cells) {
    const found = c.entries.find(e => e.id === draggedId);
    if (found) { draggedEntry = found; break; }
  }
  if (!draggedEntry) return;

  const cell = scheduleData.cells.find(c => c.day === day && c.time_slot === slot);
  const entries = (cell && cell.entries) || [];

  if (entries.some(e => e.id === draggedId)) return;

  const hasSameGroup = entries.some(e => e.target_groups === draggedEntry.target_groups);

  if (!hasSameGroup) {
    await moveEntryToSlot(draggedId, day, slot);
  } else {
    const targetEntry = entries.find(e => e.target_groups === draggedEntry.target_groups);
    openSwapModal(draggedId, targetEntry.id, targetEntry.course_code, day, slot);
  }
}

async function moveEntryToSlot(entryId, day, time_slot) {
  try {
    const res = await apiFetch(API + "/conflicts/entries/" + entryId, {
      method: "PUT",
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + getToken() },
      body: JSON.stringify({ day, time_slot }),
    });

    const data = await res.json();

    if (!res.ok) {
        showNotice(data.detail || "Move failed.", "error");
        await refreshGrid();
        return;
    }
    await refreshGrid();
  } catch (err) {
    showNotice("Failed to save change. Network error.", "error");
    await refreshGrid();
  }
}

function openSwapModal(draggedId, targetId, targetCourse, targetDay, targetSlot) {
  pendingSwap = { draggedId, targetId };
  const draggedCell = scheduleData.cells.find(c => c.entries.some(e => e.id === draggedId));
  const draggedEntry = draggedCell.entries.find(e => e.id === draggedId);

  document.getElementById("swapLineA").innerHTML = `<b>${escapeHTML(draggedEntry.course_code)}</b> — ${draggedCell.day} ${draggedCell.time_slot} · Room ${escapeHTML(draggedEntry.room_code)}`;
  document.getElementById("swapLineB").innerHTML = `<b>${escapeHTML(targetCourse)}</b> — ${targetDay} ${targetSlot} · Room ${escapeHTML(scheduleData.cells.find(c => c.entries.some(e => e.id === targetId)).entries.find(e => e.id === targetId).room_code)}`;

  document.getElementById("swapModal").classList.add("open");
}

function closeSwapModal() {
  pendingSwap = null;
  document.getElementById("swapModal").classList.remove("open");
}

async function confirmSwap() {
  if (!pendingSwap) return;
  try {
    const res = await apiFetch(API + "/conflicts/swap", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + getToken() },
      body: JSON.stringify({ entry_id_a: pendingSwap.draggedId, entry_id_b: pendingSwap.targetId }),
    });
    if (!res.ok) throw new Error("Swap failed");
    closeSwapModal();
    await refreshGrid();
  } catch (err) {
    showNotice("Swap failed. The cards have been reverted.", "error");
    closeSwapModal();
    await refreshGrid();
  }
}

// ============================================================
// ★ Timetable Export (US25)
// ============================================================
function exportTimetable() {
    if (typeof html2pdf === "undefined") {
        showNotice("Export library failed to load. Please check your internet connection and refresh.", "error");
        console.error("html2pdf is not defined. CDN may be blocked or failed to load.");
        return;
    }

    const element = document.getElementById("print-area");
    if (!element) return;

    if (!scheduleData || !scheduleData.cells || scheduleData.cells.every(c => c.entries.length === 0)) {
        showNotice("No classes to export.", "info");
        return;
    }

    const printTitle = document.getElementById("print-title");
    const printDate = document.getElementById("print-date");
    if (printTitle && printDate) {
        printTitle.style.display = "block";
        printDate.textContent = new Date().toLocaleString();
    }

    const dateStr = new Date().toISOString().split('T')[0];
    const userRole = scheduleIsAdmin ? "Admin" : "Personal";
    const filename = `Timetable_${userRole}_${dateStr}.pdf`;

    const opt = {
        margin:       10,
        filename:     filename,
        image:        { type: 'jpeg', quality: 0.98 },
        html2canvas:  { scale: 2, useCORS: true, scrollY: 0 },
        jsPDF:        { unit: 'mm', format: 'a4', orientation: 'landscape' },
        pagebreak:    { mode: ['css', 'legacy'], avoid: ['tr', 'td', '.entry-card'] }
    };

    forceTableLayout = true;
    renderScheduleGrid();
    element.classList.add("exporting");
    element.style.background = "#ffffff";

    showNotice("Generating PDF, please wait...", "info");

    html2pdf().set(opt).from(element).save().then(() => {
        forceTableLayout = false;
        renderScheduleGrid();
        element.classList.remove("exporting");
        element.style.background = "";
        if (printTitle) printTitle.style.display = "none";
        showNotice("PDF exported successfully!", "success");
    }).catch(err => {
        console.error("PDF Export Error: ", err);
        forceTableLayout = false;
        renderScheduleGrid();
        element.classList.remove("exporting");
        element.style.background = "";
        if (printTitle) printTitle.style.display = "none";
        showNotice("Failed to generate PDF. Check browser console for details.", "error");
    });
}

// ============================================================
// ★ Change Requests - User Side (US24)
// ============================================================
function openDetailsModal(entryId, courseCode, courseName, sessionType, day, slot, roomCode, teacherName, targetGroups) {
    currentRequestEntryId = entryId;

    document.getElementById("detailCourseName").textContent = `${courseCode} - ${courseName}`;
    document.getElementById("detailType").textContent = sessionType.toUpperCase();
    document.getElementById("detailTime").textContent = `${day}, ${slot}`;
    document.getElementById("detailRoom").textContent = roomCode;
    document.getElementById("detailTeacher").textContent = teacherName || "-";
    document.getElementById("detailGroup").textContent = targetGroups || "All";

    document.getElementById("detailRequestBtn").setAttribute("data-course", courseCode);

    document.getElementById("detailsModal").classList.add("open");
}

function closeDetailsModal() {
    document.getElementById("detailsModal").classList.remove("open");
    currentRequestEntryId = null;
}

function startRequestFromDetails() {
    const courseCode = document.getElementById("detailRequestBtn").getAttribute("data-course");
    const entryIdToRequest = currentRequestEntryId;
    closeDetailsModal();
    currentRequestEntryId = entryIdToRequest;
    document.getElementById("reqEntryLabel").textContent = `For class: ${courseCode}`;
    document.getElementById("reqReason").value = "";
    clearFieldError("reqReason");
    document.getElementById("requestModal").classList.add("open");
}

function closeRequestModal() {
    currentRequestEntryId = null;
    document.getElementById("requestModal").classList.remove("open");
}

async function submitChangeRequest() {
    if (!currentRequestEntryId) return;
    if (!validateRequired(document.getElementById("requestModal"))) return;
    const reason = document.getElementById("reqCategory").value + ": " + document.getElementById("reqReason").value.trim();

    const res = await apiFetch(API + "/conflicts/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": "Bearer " + getToken() },
        body: JSON.stringify({ entry_id: currentRequestEntryId, reason })
    });
    const data = await res.json();

    if (!res.ok) {
        showNotice(data.detail || "Failed to submit request.", "error");
        return;
    }

    closeRequestModal();
    showNotice("Request submitted successfully! The admin will review it.", "success");
    loadChangeRequests();
}

// ============================================================
// ★ Change Requests - Admin Side (US24)
// ============================================================
function toggleRequestPanel(show) {
    const panel = document.getElementById("adminRequestPanel");
    const toggleBtn = document.getElementById("reqToggleBtn");
    if (!panel || !toggleBtn) return;

    if (show) {
        panel.style.display = "block";
        toggleBtn.style.display = "none";
        loadChangeRequests();
    } else {
        panel.style.display = "none";
        toggleBtn.style.display = "flex";
    }
}

async function loadChangeRequests() {
    const path = scheduleIsAdmin ? "/conflicts/requests?status=all" : "/conflicts/requests/mine";
    const res = await apiFetch(API + path, { headers: { "Authorization": "Bearer " + getToken() } });
    if (!res.ok) return;
    allRequests = await res.json();

    const pending = allRequests.filter(r => r.status === "pending").length;
    const badgeEl = document.getElementById("reqBadge");
    badgeEl.textContent = pending;
    badgeEl.style.display = scheduleIsAdmin && pending > 0 ? "inline-flex" : "none";
    renderRequestList();
}

function renderRequestList() {
    const status = scheduleIsAdmin ? document.getElementById("reqStatusFilter").value : "all";
    const category = scheduleIsAdmin ? document.getElementById("reqCategoryFilter").value : "all";
    const shown = allRequests.filter(r => (status === "all" || r.status === status)
        && (category === "all" || r.reason.startsWith(category + ":")));
    document.getElementById("reqCount").textContent = shown.length;
    const listEl = document.getElementById("reqList");

    if (shown.length === 0) {
        listEl.innerHTML = `<div class="req-empty">No requests.</div>`;
        return;
    }

    listEl.innerHTML = shown.map(r => `
        <div class="req-card" onclick="locateScheduleEntry(${r.entry_id || 0})">
            <div class="title">${escapeHTML(r.course_code)} · ${escapeHTML(r.status.toUpperCase())}</div>
            ${scheduleIsAdmin ? `<div class="meta">From: <b>${escapeHTML(r.requester_name)}</b> (${escapeHTML(r.requester_role)})</div>` : ""}
            <div class="meta">${escapeHTML(r.day || "")} ${escapeHTML(r.time_slot || "")}</div>
            <div class="reason">"${escapeHTML(r.reason)}"</div>
            ${r.admin_note ? `<div class="meta">Admin note: ${escapeHTML(r.admin_note)}</div>` : ""}
            ${scheduleIsAdmin && r.status === "pending" ? `
            <input id="reqNote-${r.id}" class="req-note" maxlength="300" placeholder="Note to requester (optional)" onclick="event.stopPropagation()" />
            <div class="req-actions">
                <button class="approve" onclick="event.stopPropagation(); handleRequest(${r.id}, 'approved')">Approve</button>
                <button class="reject" onclick="event.stopPropagation(); handleRequest(${r.id}, 'rejected')">Reject</button>
            </div>` : ""}
        </div>
    `).join("");
}

async function handleRequest(reqId, status) {
    const res = await apiFetch(API + `/conflicts/requests/${reqId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", "Authorization": "Bearer " + getToken() },
        body: JSON.stringify({ status, admin_note: ((document.getElementById("reqNote-" + reqId) || {}).value || "").trim() || null })
    });
    const data = await res.json();

    if (!res.ok) {
        showNotice(data.detail || "Failed to update request.", "error");
        return;
    }

    showNotice(`Request ${status}.`, "success");
    loadChangeRequests();
}

function locateScheduleEntry(entryId) {
    document.querySelectorAll('.highlight-entry').forEach(el => el.classList.remove('highlight-entry'));

    let needsRender = false;
    if (currentViewMode !== 'weekly') {
        currentViewMode = 'weekly';
        document.getElementById("viewModeSelect").value = 'weekly';
        document.getElementById("dailyDaySelect").style.display = "none";
        needsRender = true;
    }
    if (!entryId) return;
    if (currentTeacherFilter !== "all") {
        currentTeacherFilter = "all";
        document.getElementById("teacherFilter").value = "all";
        needsRender = true;
    }
    if (currentProgramFilter !== "all") {
        currentProgramFilter = "all";
        document.getElementById("programFilter").value = "all";
        needsRender = true;
    }
    if (needsRender) renderScheduleGrid();

    const el = document.querySelector(`[data-entry-id="${entryId}"]`);

    if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.classList.add('highlight-entry');
        setTimeout(() => el.classList.remove('highlight-entry'), 3000);
    } else {
        showNotice("Locating class...", "info");
        refreshGrid().then(() => {
            const newEl = document.querySelector(`[data-entry-id="${entryId}"]`);
            if (newEl) {
                newEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
                newEl.classList.add('highlight-entry');
                setTimeout(() => newEl.classList.remove('highlight-entry'), 3000);
            } else {
                showNotice("This class has been updated or removed from the latest timetable. Please reject this request.", "warning");
            }
        });
    }
}

// ============================================================
// ★ User Notification System
// ============================================================
let currentNotifications = [];

async function checkUserNotifications() {
    if (scheduleIsAdmin) return;

    const res = await apiFetch(API + "/conflicts/requests/notifications", { headers: { "Authorization": "Bearer " + getToken() } });
    if (!res.ok) return;

    currentNotifications = await res.json();
    if (currentNotifications.length > 0) showUserNotification();
}

function showUserNotification() {
    const banner = document.getElementById("userNotificationBanner");
    const content = document.getElementById("userNotificationContent");
    if (!banner || !content) return;

    const n = currentNotifications[0];
    const isApproved = n.status === "approved";

    const statusText = isApproved ? `<span class="status-ok">APPROVED</span>` : `<span class="status-bad">REJECTED</span>`;
    const adminNote = n.admin_note ? `<br><span class="note-small">Admin note: ${escapeHTML(n.admin_note)}</span>` : '';

    content.innerHTML = `Your request for <b>${escapeHTML(n.course_code)} - ${escapeHTML(n.course_name)}</b> has been ${statusText}.${adminNote}`;
    banner.style.display = "flex";
}

async function dismissNotification() {
    const banner = document.getElementById("userNotificationBanner");
    if (banner) banner.style.display = "none";

    if (currentNotifications.length === 0) return;

    const n = currentNotifications[0];
    await apiFetch(API + `/conflicts/requests/${n.id}/read`, { method: "PUT", headers: { "Authorization": "Bearer " + getToken() } });

    currentNotifications.shift();
    if (currentNotifications.length > 0) showUserNotification();
}

// ============================================================
// ★ Admin 专属冲突提示框
// ============================================================
function showEntryTooltip(evt, entryId) {
  if (!scheduleIsAdmin) return;

  const tt = document.getElementById("tooltip");
  const cell = scheduleData.cells.find(c => c.entries.some(e => e.id === entryId));
  if (!cell) return;

  const entry = cell.entries.find(e => e.id === entryId);
  const conflicts = (scheduleData.conflicts || []).filter(c => c.entry_ids.includes(entryId));

  if (conflicts.length === 0) return;

  let html = `
    <div class="tt-title">${escapeHTML(entry.course_code)} · ${escapeHTML(entry.session_type)}</div>
    <div class="tt-row"><span class="tt-label">Room</span>${escapeHTML(entry.room_code)}</div>
    <div class="tt-row"><span class="tt-label">Teacher</span>${escapeHTML(entry.teacher_name || "-")}</div>
    <div class="tt-row"><span class="tt-label">Groups</span>${escapeHTML(entry.target_groups || "-")}</div>
  `;

  if (conflicts.length > 0) {
    html += `<div class="tt-row" style="margin-top:8px;border-top:1px solid #374151;padding-top:6px;">`;
    conflicts.forEach(c => { html += `<div style="color:#fca5a5;">⚠ ${escapeHTML(c.message)}</div>`; });
    html += `</div>`;
  }

  tt.innerHTML = html;
  tt.style.display = "block";
  moveTooltip(evt);
}

function moveTooltip(evt) {
  const tt = document.getElementById("tooltip");
  const padding = 14;
  let x = evt.clientX + padding;
  let y = evt.clientY + padding;
  const rect = tt.getBoundingClientRect();
  if (x + rect.width > window.innerWidth - 8) { x = evt.clientX - rect.width - padding; }
  if (y + rect.height > window.innerHeight - 8) { y = evt.clientY - rect.height - padding; }
  tt.style.left = x + "px";
  tt.style.top = y + "px";
}

function hideTooltip() {
    const tt = document.getElementById("tooltip");
    if (tt) tt.style.display = "none";
}

// ============================================================
// ★ 拖拽时边缘自动滚动
// ============================================================
function startAutoScroll(direction, speed) {
    if (autoScrollTimer) return;
    autoScrollTimer = setInterval(() => { window.scrollBy(0, direction * speed); }, 16);
}

function stopAutoScroll() {
    if (autoScrollTimer) { clearInterval(autoScrollTimer); autoScrollTimer = null; }
}

document.addEventListener("dragover", function(e) {
    if (!draggingEntryId) return;
    const threshold = 120;
    const speed = 15;
    const y = e.clientY;
    const windowHeight = window.innerHeight;
    if (y < threshold) { startAutoScroll(-1, speed); }
    else if (y > windowHeight - threshold) { startAutoScroll(1, speed); }
    else { stopAutoScroll(); }
});

document.addEventListener("dragleave", stopAutoScroll);
document.addEventListener("drop", stopAutoScroll);

document.addEventListener("DOMContentLoaded", initSchedulePage);
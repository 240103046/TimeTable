// static/js/core/dashboard.js
let userFormDepts = [];

function toggleUserRoleFields() {
  const role = document.getElementById("newRole").value;
  document.getElementById("studentFields").style.display = role === "student" ? "grid" : "none";
  document.getElementById("emailField").style.display = role === "student" ? "none" : "flex";
}

function onAddUserDeptChange() {
  const dept = document.getElementById("newDepartment").value;
  const progSel = document.getElementById("newProgram");
  const trackSel = document.getElementById("newTrack");
  progSel.innerHTML = `<option value="">-- Select --</option>`;
  trackSel.innerHTML = `<option value="">-- Select --</option>`;
  if (!dept) return;
  const d = userFormDepts.find(x => x.name === dept);
  if (d) progSel.innerHTML += d.programs.map(p => `<option value="${p.id}">${p.name}</option>`).join("");
}

function onAddUserProgChange() {
  const progId = parseInt(document.getElementById("newProgram").value);
  const trackSel = document.getElementById("newTrack");
  trackSel.innerHTML = `<option value="">-- Select --</option>`;
  if (!progId) return;
  apiFetch(API + "/programs", { headers: { "Authorization": "Bearer " + getToken() } })
    .then(res => res.json())
    .then(progs => {
      const p = progs.find(x => x.id === progId);
      if (p && p.tracks) p.tracks.split(",").forEach(t => trackSel.innerHTML += `<option value="${t.trim()}">${t.trim()}</option>`);
    });
}

function validateUserField(id) {
  const el = document.getElementById(id);
  const msg = document.getElementById(id + "Msg");
  if (!el || !msg) return true;

  const v = el.value.trim();
  let err = "";

  if (!v) {
    err = "This field is required.";
  }

  msg.textContent = err;
  if (err) { el.style.boxShadow = "0 0 0 2px #ba1a1a"; return false; }
  el.style.boxShadow = "none";
  return true;
}

const renderCard = (label, value, colorType = "default", subtext = "", iconSvg = "") => {
    const colorMap = {
        "error": "text-red-600 bg-red-50",
        "success": "text-emerald-700 bg-emerald-50",
        "primary": "text-blue-900 bg-blue-50",
        "warning": "text-amber-600 bg-amber-50",
        "default": "text-slate-700 bg-surface-container-low"
    };
    const currentColor = colorMap[colorType] || colorMap["default"];
    const iconBg = currentColor.split(" ")[1];
    const iconText = currentColor.split(" ")[0];

    return `
    <div class="bg-white p-5 rounded-2xl shadow-sm navy-card-border flex flex-col justify-between gap-4 transition-all hover:shadow-md">
        <div class="flex items-center justify-between">
            <span class="text-xs font-semibold text-on-surface-variant uppercase tracking-wide">${label}</span>
            <span class="p-1.5 rounded-full ${iconBg} ${iconText}">
                ${iconSvg || `<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg>`}
            </span>
        </div>
        <div>
            <span class="text-3xl font-bold leading-none ${iconText}">${value}</span>
            <p class="text-xs text-on-surface-variant mt-2 font-medium">${subtext}</p>
        </div>
    </div>
    `;
};

async function initDashboard() {
  const kpiGrid = document.getElementById("kpiGrid");
  if (!kpiGrid) return;

  const token = getToken();
  if (!token) { window.location.href = "/login.html"; return; }

  const res = await apiFetch(API + "/dashboard/summary", { headers: { "Authorization": "Bearer " + token } });
  if (!res.ok) { localStorage.clear(); window.location.href = "/login.html"; return; }
  const data = await res.json();

  document.getElementById("welcome").textContent = "Welcome, " + data.user.full_name;
  document.getElementById("userInfo").textContent = data.user.email + " · " + data.user.roles.join(", ").toUpperCase();

  const panel = document.getElementById("rolePanel");

  // 👑 管理员看板
  if (data.role === "admin") {
    const a = data.admin;
    kpiGrid.innerHTML = `
      ${renderCard("Active Conflicts", a.active_conflicts, a.active_conflicts > 0 ? "error" : "success", a.active_conflicts > 0 ? "Needs Attention" : "All Clear", `<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"></path></svg>`)}
      ${renderCard("Timetable Score", a.constraint_score, "primary", "Out of 100", `<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg>`)}
      ${renderCard("Room Utilization", a.utilization + "%", "warning", "Overall capacity used", `<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4"></path></svg>`)}
      ${renderCard("Total Courses", a.total_courses, "default", "Active curriculum", `<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253"></path></svg>`)}
      ${renderCard("Total Faculty", a.total_teachers, "default", "Active staff members", `<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z"></path></svg>`)}
    `;

    // 系统状态面板
    const gs = document.getElementById("genStatus");
    if (gs) {
      const ok = a.generation_status === 'Completed';
      gs.innerHTML = `<span class="w-2 h-2 rounded-full ${ok ? 'bg-emerald-500 animate-pulse' : 'bg-gray-400'}"></span> Generation: ${a.generation_status}`;
      gs.classList.remove("hidden");
      gs.classList.add("flex");
    }
    panel.classList.add("hidden");

    document.getElementById("adminPanel").classList.remove("hidden");
    document.getElementById("adminPanel").classList.add("flex");

  }
  // 👨‍🏫 老师看板
  else if (data.role === "teacher") {
    const t = data.teacher;
    kpiGrid.innerHTML = `
      ${renderCard("My Weekly Hours", t.weekly_hours, "primary", "Teaching load")}
      ${renderCard("Classes Today", t.today_classes, "success", "Sessions scheduled")}
      ${renderCard("Next Room", t.next_class.room, "warning", `At ${t.next_class.time}`)}
    `;

    const rows = t.weekly_schedule.map(x => `
      <tr class="border-b border-outline-variant/20 hover:bg-surface-container/50 transition-colors">
        <td class="py-3 px-4 font-mono text-sm">${x.day}</td>
        <td class="py-3 px-4 font-mono text-sm text-on-surface-variant">${x.time}</td>
        <td class="py-3 px-4 font-semibold text-sm">${x.course}</td>
        <td class="py-3 px-4 text-sm">${x.room}</td><td class="py-3 px-4 text-sm text-on-surface-variant">${x.group}</td>
      </tr>
    `).join("");
    panel.innerHTML = `
      <h2 class="font-headline font-bold text-lg mb-4">My Weekly Schedule</h2>
      <div class="overflow-x-auto">
        <table class="w-full text-left border-collapse">
          <thead><tr class="bg-surface-container/50 text-on-surface-variant text-xs uppercase tracking-wider"><th class="py-3 px-4 font-semibold">Day</th><th class="py-3 px-4 font-semibold">Time</th><th class="py-3 px-4 font-semibold">Course</th><th class="py-3 px-4 font-semibold">Room</th><th class="py-3 px-4 font-semibold">Group</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="5" class="py-8 text-center text-on-surface-variant text-sm">No classes scheduled.</td></tr>'}</tbody>
        </table>
      </div>
    `;
  }

  // 👨‍🎓 学生看板
  else {
    const s = data.student;
    kpiGrid.innerHTML = `
      ${renderCard("Classes Today", s.today_classes, "primary", "Today's load")}
      ${renderCard("Next Course", s.next_class.course, "success", `At ${s.next_class.time}`)}
      ${renderCard("Next Room", s.next_class.room, "warning", "Location")}
    `;
    const rows = s.today_schedule.map(x => `
      <tr class="border-b border-outline-variant/20 hover:bg-surface-container/50 transition-colors">
        <td class="py-3 px-4 font-mono text-sm text-on-surface-variant">${x.time}</td>
        <td class="py-3 px-4 font-semibold text-sm">${x.course}</td>
        <td class="py-3 px-4 text-sm">${x.room}</td>
        <td class="py-3 px-4 text-sm text-on-surface-variant">${x.teacher}</td>
      </tr>
    `).join("");
    panel.innerHTML = `
      <h2 class="font-headline font-bold text-lg mb-4">My Schedule Today</h2>
      <div class="overflow-x-auto">
        <table class="w-full text-left border-collapse">
          <thead><tr class="bg-surface-container/50 text-on-surface-variant text-xs uppercase tracking-wider"><th class="py-3 px-4 font-semibold">Time</th><th class="py-3 px-4 font-semibold">Course</th><th class="py-3 px-4 font-semibold">Room</th><th class="py-3 px-4 font-semibold">Teacher</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="4" class="py-8 text-center text-on-surface-variant text-sm">No classes today!</td></tr>'}</tbody>
        </table>
      </div>
    `;
  }

  // 处理添加用户的逻辑 (保持不变)
  if (data.role === "admin") {
    try {
      const deptRes = await apiFetch(API + "/student-groups/departments", { headers: { "Authorization": "Bearer " + token } });
      if (deptRes.ok) {
        userFormDepts = await deptRes.json();
        const deptSel = document.getElementById("newDepartment");
        if (deptSel) {
          deptSel.innerHTML = `<option value="">-- Select --</option>` +
            userFormDepts.map(d => `<option value="${d.name}">${d.name}</option>`).join("");
        }
      }
    } catch(e) { console.error(e); }

    toggleUserRoleFields();

    ["newFullName", "newEmail", "newEnrollmentYear", "newDepartment", "newProgram"].forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      const evt = el.tagName === "SELECT" ? "change" : "input";
      el.addEventListener(evt, () => {
        validateUserField(id);
        document.getElementById("addUserMsg").textContent = "";
      });
    });

    const form = document.getElementById("addUserForm");
    if (form) {
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const msg = document.getElementById("addUserMsg");
        msg.textContent = "";
        msg.style.color = "initial";

        const role = document.getElementById("newRole").value;

        let okName = validateUserField("newFullName");
        let okEmail = true, okYear = true, okDept = true, okProg = true;

        if (role === "student") {
          okYear = validateUserField("newEnrollmentYear");
          okDept = validateUserField("newDepartment");
          okProg = validateUserField("newProgram");
        } else {
          okEmail = validateUserField("newEmail");
        }

        if (!okName || !okEmail || !okYear || !okDept || !okProg) {
          msg.style.color = "#ba1a1a";
          msg.textContent = "Please fix the errors above.";
          return;
        }

        const payload = {
          role: role,
          full_name: document.getElementById("newFullName").value.trim(),
        };

        if (role === "student") {
          payload.enrollment_year = parseInt(document.getElementById("newEnrollmentYear").value);
          payload.program_id = parseInt(document.getElementById("newProgram").value);
          payload.track = document.getElementById("newTrack").value;
          payload.email = document.getElementById("newStudentEmail").value.trim() || null;
        } else {
          payload.email = document.getElementById("newEmail").value.trim();
        }

        const r = await apiFetch(API + "/auth/admin/users", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token },
          body: JSON.stringify(payload),
        });
        const result = await r.json();

        if (!r.ok) {
          msg.style.color = "#ba1a1a";
          msg.textContent = result.detail || "Failed to create user.";
          return;
        }

        msg.style.color = "#10b981";
        if (role === "student") {
          msg.innerHTML = `✅ Student created! ID: <b>${result.user.student_id}</b> · Email: <b>${result.user.email.replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]))}</b> · Password: <b>${result.user.default_password}</b>`;
        } else {
          msg.innerHTML = `✅ ${role} created! Email: <b>${result.user.email}</b> · Password: <b>${result.user.default_password}</b>`;
        }

        form.reset();
        toggleUserRoleFields();
      });
    }
  }

    if (data.role === "admin") {
      const adminSection = document.getElementById("adminResetSection");
      if (adminSection) {
          adminSection.classList.remove("hidden");
          adminSection.classList.add("flex");
      }
  }

  // ★ 检查是否有房间预约的通知
  if (data.role === "teacher") {
      checkBookingNotifications();
  }
}

// ============================================================
// ★ 老师房间预约通知系统
// ============================================================
let currentBookingNotifications = [];
let currentBookingNotifId = null;

async function checkBookingNotifications() {
    const res = await apiFetch(API + "/rooms/booking-notifications", { headers: { "Authorization": "Bearer " + getToken() } });
    if (!res.ok) return;

    currentBookingNotifications = await res.json();
    if (currentBookingNotifications.length > 0) {
        showBookingNotification();
    }
}

function showBookingNotification() {
    const banner = document.getElementById("bookingNotificationBanner");
    const content = document.getElementById("bookingNotificationContent");
    if (!banner || !content) return;

    const n = currentBookingNotifications[0];
    currentBookingNotifId = n.id;

    let statusText = "";
    if (n.status === "approved") {
        statusText = `<span style="color:#16a34a; font-weight:bold;">APPROVED</span>`;
    } else {
        statusText = `<span style="color:#dc2626; font-weight:bold;">REJECTED / REMOVED</span>`;
    }

    const adminNote = n.admin_note ? `<br><span style="font-size:12px; color:#64748b; font-style:italic;">Admin note: "${escapeHTML(n.admin_note)}"</span>` : '';

    content.innerHTML = `Your request for <b>${escapeHTML(n.room_name)}</b> on <b>${escapeHTML(n.day)} ${escapeHTML(n.time_slot)}</b> has been ${statusText}.${adminNote}`;
    banner.style.display = "flex";
}

async function dismissBookingNotification() {
    document.getElementById("bookingNotificationBanner").style.display = "none";

    if (!currentBookingNotifId) return;

    await apiFetch(API + `/rooms/booking-notifications/${currentBookingNotifId}/read`, {
        method: "PUT",
        headers: { "Authorization": "Bearer " + getToken() }
    });

    currentBookingNotifications.shift();
    if (currentBookingNotifications.length > 0) {
        showBookingNotification();
    } else {
        currentBookingNotifId = null;
    }
}

// ============================================================
// ★ Change Password & Forget Password 逻辑
// ============================================================
function openChangePwdModal() {
    document.getElementById("changePwdModal").classList.remove("hidden");
    document.getElementById("changePwdModal").classList.add("flex");
    document.getElementById("oldPwd").value = "";
    document.getElementById("newPwd").value = "";
    document.getElementById("confirmPwd").value = "";
    document.getElementById("pwdMsg").classList.add("hidden");
}

function closeChangePwdModal() {
    document.getElementById("changePwdModal").classList.add("hidden");
    document.getElementById("changePwdModal").classList.remove("flex");
}

async function submitChangePassword() {
    const oldPwd = document.getElementById("oldPwd").value;
    const newPwd = document.getElementById("newPwd").value;
    const confirmPwd = document.getElementById("confirmPwd").value;
    const msgEl = document.getElementById("pwdMsg");

    msgEl.classList.remove("hidden", "text-red-600", "text-green-600");

    if (!oldPwd || !newPwd || !confirmPwd) {
        msgEl.textContent = "Please fill in all fields.";
        msgEl.classList.add("text-red-600");
        return;
    }
    if (newPwd !== confirmPwd) {
        msgEl.textContent = "New passwords do not match.";
        msgEl.classList.add("text-red-600");
        return;
    }
    if (newPwd.length < 6) {
        msgEl.textContent = "Password must be at least 6 characters.";
        msgEl.classList.add("text-red-600");
        return;
    }

    const res = await apiFetch(API + "/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": "Bearer " + getToken() },
        body: JSON.stringify({ old_password: oldPwd, new_password: newPwd })
    });
    const data = await res.json();

    if (!res.ok) {
        msgEl.textContent = data.detail || "Failed to change password.";
        msgEl.classList.add("text-red-600");
        return;
    }

    msgEl.textContent = "Password changed successfully!";
    msgEl.classList.add("text-green-600");
    setTimeout(closeChangePwdModal, 1500);
}

// ============================================================
// ★ Admin 重置其他用户密码
// ============================================================
async function submitAdminResetUser() {
    const email = document.getElementById("targetUserEmail").value.trim();
    const msgEl = document.getElementById("adminResetMsg");

    msgEl.classList.add("hidden");
    msgEl.classList.remove("text-red-600", "text-green-600");

    if (!email) {
        msgEl.textContent = "Please enter the user's email.";
        msgEl.classList.add("text-red-600");
        msgEl.classList.remove("hidden");
        return;
    }

    const res = await apiFetch(API + "/auth/admin/reset-user-password", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": "Bearer " + getToken() },
        body: JSON.stringify({ email })
    });
    const data = await res.json();

    if (!res.ok) {
        msgEl.textContent = data.detail || "Failed to reset password.";
        msgEl.classList.add("text-red-600");
        msgEl.classList.remove("hidden");
        return;
    }

    // 成功，显示默认密码
    msgEl.innerHTML = `✅ Password reset for <b>${escapeHTML(data.target_email)}</b>.<br>Default password: <b class="font-mono text-sm bg-orange-100 px-2 py-0.5 rounded">${escapeHTML(data.default_password)}</b><br>Please inform the user to log in and change it immediately.`;
    msgEl.classList.add("text-green-700");
    msgEl.classList.remove("hidden");

    document.getElementById("targetUserEmail").value = "";
}


document.addEventListener("DOMContentLoaded", initDashboard);
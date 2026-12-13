// static/js/master_data/rooms.js
// Page script.

let editingRoomId = null;
let isAdmin = false;

function typeBadgeClass(t) {
  const map = {
    "Regular Classroom": "badge-blue",
    "Office": "badge-blue",
    "Computer Lab": "badge-sky",
    "Lecture Hall": "badge-indigo",
    "Seminar Room": "badge-rose"
  };
  return map[t] || "badge-green";
}

// Required-ness is declared in the HTML (`required`); this adds the capacity format rule.
function validateRoomForm() {
  const form = document.getElementById("roomForm");
  let ok = validateRequired(form);

  const capEl = document.getElementById("capacity");
  const v = capEl.value.trim();
  if (v) {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1) {
      setFieldError(capEl, "Capacity must be a positive integer.");
      ok = false;
    }
  }
  return ok;
}

function setFormMsg(text, ok) {
  const msg = document.getElementById("formMsg");
  if (!msg) return;
  msg.textContent = text;
  msg.style.color = ok ? "var(--success-text)" : "var(--danger)";
}

async function initRoomsPage() {
  const table = document.getElementById("roomTable");
  if (!table) return;

  const token = getToken();
  if (!token) { window.location.href = "/login.html"; return; }

  const meRes = await apiFetch(API + "/auth/me", { headers: { "Authorization": "Bearer " + token } });
  if (!meRes.ok) { localStorage.clear(); window.location.href = "/login.html"; return; }
  const me = await meRes.json();
  isAdmin = me.roles.includes("admin");

  const typesRes = await apiFetch(API + "/rooms/types");
  const types = await typesRes.json();
  const typeSelect = document.getElementById("room_type");
  if (typeSelect) typeSelect.innerHTML = types.map(t => `<option value="${t}">${t}</option>`).join("");

  const formPanel = document.getElementById("formPanel");
  const accessMsg = document.getElementById("accessMsg");
  const actionCol = document.getElementById("actionCol");

  if (isAdmin) {
    if (formPanel) formPanel.style.display = "block";
    if (accessMsg) accessMsg.textContent = "";
  } else {
    if (formPanel) formPanel.style.display = "none";
    if (actionCol) actionCol.style.display = "none";
    if (accessMsg) accessMsg.textContent = "You have read-only access.";
  }

  const form = document.getElementById("roomForm");
  if (form) {
    form.addEventListener("input", () => setFormMsg("", true));

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      setFormMsg("", true);

      if (!validateRoomForm()) return;

      const payload = {
        campus: document.getElementById("campus").value.trim() || null,
        building: document.getElementById("building").value.trim(),
        room_code: document.getElementById("room_code").value.trim(),
        capacity: parseInt(document.getElementById("capacity").value.trim(), 10),
        room_type: document.getElementById("room_type").value,
        equipment: document.getElementById("equipment").value.trim() || null,
      };

      const url = editingRoomId ? API + "/rooms/" + editingRoomId : API + "/rooms";
      const method = editingRoomId ? "PUT" : "POST";

      const r = await apiFetch(url, {
        method, headers: { "Content-Type": "application/json", "Authorization": "Bearer " + getToken() },
        body: JSON.stringify(payload),
      });
      const data = await r.json();

      if (!r.ok) {
        const detail = data.detail || "Failed";
        if (detail.toLowerCase().includes("already exists")) {
          setFieldError("room_code", detail);
        } else {
          setFormMsg(detail, false);
        }
        return;
      }

      setFormMsg(editingRoomId ? "Room updated successfully" : `Room ${data.room_code} added successfully`, true);

      editingRoomId = null;
      document.getElementById("formSubmitBtn").textContent = "Save Room";
      document.getElementById("formTitle").textContent = "Add Room";
      form.reset();
      clearFormErrors(form);
      loadRooms();
    });
  }
  loadRooms();
}

async function loadRooms() {
  const tbody = document.getElementById("roomTable");
  if (!tbody) return;

  const res = await apiFetch(API + "/rooms", { headers: { "Authorization": "Bearer " + getToken() } });
  if (!res.ok) { tbody.innerHTML = `<tr><td colspan="7" class="empty-row">Failed to load rooms</td></tr>`; return; }
  const rooms = await res.json();

  if (rooms.length === 0) { tbody.innerHTML = `<tr><td colspan="7" class="empty-row">No rooms yet.</td></tr>`; return; }

  tbody.innerHTML = rooms.map(r => `
    <tr>
      <td>${r.campus || "-"}</td>
      <td>${r.building}</td>
      <td><b>${r.room_code}</b></td>
      <td>${r.capacity}</td>
      <td><span class="badge ${typeBadgeClass(r.room_type)}">${r.room_type}</span></td>
      <td>${r.equipment || "-"}</td>
      ${isAdmin ? `<td><button class="btn-edit" onclick="editRoom(${r.id})">Edit</button><button class="btn-del" onclick="deleteRoom(${r.id})">Delete</button></td>` : `<td></td>`}
    </tr>
  `).join("");
}

async function editRoom(id) {
  const res = await apiFetch(API + "/rooms", { headers: { "Authorization": "Bearer " + getToken() } });
  if (!res.ok) return;
  const rooms = await res.json();
  const room = rooms.find(r => r.id === id);
  if (!room) return;

  clearFormErrors(document.getElementById("roomForm"));
  setFormMsg("", true);

  document.getElementById("campus").value = room.campus || "";
  document.getElementById("building").value = room.building;
  document.getElementById("room_code").value = room.room_code;
  document.getElementById("capacity").value = room.capacity;
  document.getElementById("room_type").value = room.room_type;
  document.getElementById("equipment").value = room.equipment || "";

  editingRoomId = id;
  document.getElementById("formTitle").textContent = "Edit Room";
  document.getElementById("formSubmitBtn").textContent = "Update Room";
  window.scrollTo({ top: 0, behavior: "smooth" });
}

async function deleteRoom(id) {
  const ok = await showConfirm("Delete Room", "Are you sure you want to delete this room? This cannot be undone.");
  if (!ok) return;

  const res = await apiFetch(API + "/rooms/" + id, { method: "DELETE", headers: { "Authorization": "Bearer " + getToken() } });
  const data = await res.json();
  if (!res.ok) { showNotice(data.detail || "Delete failed", "error"); return; }
  showNotice("Room deleted", "success");
  loadRooms();
}

function filterRooms() {
  const el = document.getElementById("roomFilter");
  if (!el) return;
  const q = el.value.toLowerCase();
  document.querySelectorAll("#roomTable tr").forEach(tr => {
    tr.style.display = tr.textContent.toLowerCase().includes(q) ? "" : "none";
  });
}

document.addEventListener("DOMContentLoaded", initRoomsPage);
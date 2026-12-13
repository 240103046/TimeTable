// static/js/core/reset_password.js
// Without a token in the URL fragment: ask for a link. With one: set a new password.

function initResetPage() {
  const requestForm = document.getElementById("requestForm");
  const resetForm = document.getElementById("resetForm");
  const messageEl = document.getElementById("error");

  const params = new URLSearchParams(window.location.hash.slice(1));
  const email = params.get("email");
  const token = params.get("token");
  (token && email ? resetForm : requestForm).hidden = false;

  async function send(path, body) {
    const res = await apiFetch(API + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    messageEl.textContent = res.ok ? data.message : data.detail;
    return res.ok;
  }

  requestForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    await send("/auth/forget-password", { email: document.getElementById("email").value.trim() });
  });

  resetForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const password = document.getElementById("newPassword").value;
    if (password !== document.getElementById("repeatPassword").value) {
      messageEl.textContent = "The passwords do not match.";
      return;
    }
    if (await send("/auth/reset-password", { email, token, new_password: password })) {
      resetForm.hidden = true;
      history.replaceState(null, "", window.location.pathname);
    }
  });
}

document.addEventListener("DOMContentLoaded", initResetPage);

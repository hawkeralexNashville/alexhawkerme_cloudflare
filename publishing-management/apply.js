(function () {
  var form = document.getElementById("apply-form");
  var success = document.getElementById("apply-success");
  var formError = document.getElementById("form-error");
  if (!form || !success) return;

  var submit = form.querySelector('button[type="submit"]');
  var required = [
    { id: "name", message: "Please enter your name." },
    { id: "email", message: "Please enter a valid email address." },
    { id: "pages", message: "Please share the Facebook page URL or URLs." },
    { id: "about", message: "Please tell us a bit about your page and what you are hoping for." },
  ];

  function field(id) {
    return document.getElementById(id);
  }

  function errorEl(id) {
    return document.getElementById(id + "-error");
  }

  function setFieldError(id, message) {
    var input = field(id);
    var note = errorEl(id);
    if (!input) return;
    if (message) {
      input.setAttribute("aria-invalid", "true");
      if (note) {
        note.hidden = false;
        note.textContent = message;
      }
    } else {
      input.removeAttribute("aria-invalid");
      if (note) {
        note.hidden = true;
        note.textContent = "";
      }
    }
  }

  function looksLikeEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
  }

  function validate() {
    var ok = true;
    required.forEach(function (item) {
      var input = field(item.id);
      var value = input ? String(input.value || "").trim() : "";
      var message = "";
      if (!value) message = item.message;
      else if (item.id === "email" && !looksLikeEmail(value)) message = item.message;
      setFieldError(item.id, message);
      if (message) ok = false;
    });
    return ok;
  }

  function showFormError(message) {
    if (!formError) return;
    formError.hidden = !message;
    formError.textContent = message || "";
  }

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    showFormError("");
    if (!validate()) {
      showFormError("Please fix the highlighted fields and try again.");
      return;
    }

    var payload = {
      name: field("name").value.trim(),
      email: field("email").value.trim(),
      pages: field("pages").value.trim(),
      followers: field("followers").value,
      monetization: field("monetization").value,
      earnings: field("earnings").value,
      website: field("website").value.trim(),
      about: field("about").value.trim(),
      website_confirm: field("website_confirm").value,
    };

    submit.disabled = true;
    submit.textContent = "Sending application…";

    fetch("/api/partnership-apply", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(payload),
    })
      .then(function (response) {
        return response.json().then(function (body) {
          return { ok: response.ok, status: response.status, body: body };
        }).catch(function () {
          return { ok: false, status: response.status, body: {} };
        });
      })
      .then(function (result) {
        if (result.ok && result.body && result.body.ok) {
          form.hidden = true;
          success.hidden = false;
          success.setAttribute("tabindex", "-1");
          success.focus();
          return;
        }
        var message = (result.body && result.body.error) || "The application could not be sent. Please try again.";
        showFormError(message);
        submit.disabled = false;
        submit.textContent = "Apply for a Publishing Partnership";
      })
      .catch(function () {
        showFormError("The application could not be sent. Please try again.");
        submit.disabled = false;
        submit.textContent = "Apply for a Publishing Partnership";
      });
  });
})();

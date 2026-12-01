import API_BASE from "../pages/config";

export async function login(username, password) {
    const res = await fetch(`${API_BASE}/login`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json"
        },
        body: JSON.stringify({
            email: username,
            password
        })
    });

    const data = await res.json();

    if (!res.ok || !data.token) {
        return {
            success: false,
            message: data.message || "Invalid credentials"
        };
    }

    localStorage.setItem("token", data.token);
    localStorage.setItem("user", JSON.stringify(data.user));

    return {
        success: true,
        user: data.user
    };
}

export function logout() {
    localStorage.removeItem("token");
    localStorage.removeItem("user");
}

export function isAuthenticated() {
    return localStorage.getItem("token") !== null;
}

export function getLoggedInUser() {
    try {
        return JSON.parse(localStorage.getItem("user") || "null");
    } catch {
        return null;
    }
}
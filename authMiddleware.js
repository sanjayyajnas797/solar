
const jwt = require("jsonwebtoken");

function authenticateToken(req, res, next) {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
        return res.status(401).json({
            success: false,
            message: "Authentication token required"
        });
    }

    const token = authHeader.split(" ")[1];

    try {
        const decoded = jwt.verify(
            token,
            process.env.JWT_SECRET || "mysecret"
        );

        req.user = decoded;
        next();

    } catch (error) {
        return res.status(401).json({
            success: false,
            message: "Invalid or expired token"
        });
    }
}

function authorizeBuilding(req, res, next) {
    if (!req.user) {
        return res.status(401).json({
            success: false,
            message: "Unauthorized"
        });
    }

    if (req.user.role === "admin") {
        return next();
    }

    if (
        req.user.role !== "building" ||
        !Array.isArray(req.user.allowedStationIds)
    ) {
        return res.status(403).json({
            success: false,
            message: "Access denied"
        });
    }

    next();
}

module.exports = {
    authenticateToken,
    authorizeBuilding
};

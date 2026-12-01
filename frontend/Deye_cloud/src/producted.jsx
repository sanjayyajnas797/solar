
import { Navigate, useLocation } from "react-router-dom";
import {
    isAuthenticated,
    getLoggedInUser
} from "./services/authservices";

export default function ProtectedRoute({
    children,
    allowedRoles = []
}) {
    const location = useLocation();

    if (!isAuthenticated()) {
        return <Navigate to="/" replace />;
    }

    const user = getLoggedInUser();

    if (!user) {
        return <Navigate to="/" replace />;
    }

    if (
        allowedRoles.length > 0 &&
        !allowedRoles.includes(user.role)
    ) {
        const redirectPath =
            user.role === "building"
                ? "/buildings"
                : "/dashboard";

        return <Navigate to={redirectPath} replace />;
    }

    return children;
}

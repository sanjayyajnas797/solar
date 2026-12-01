
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";

import Login from "./pages/Login";
import Mainbuilding from "./pages/mainbuilding";
import Buildings from "./pages/building";
import DeviceDashboard from "./pages/devicedashboard";

import Btps from "./BTPS/BTPS";
import Nlcic from "./NLCIC/Nlcic";
import Ntpl from "./NTPL/NTPL";
import Nuppl from "./NUPPL/Nuppl";
import Type4 from "./NUPPL/Type4";
import Type3 from "./NUPPL/Type3";

import ProtectedRoute from "./producted";
import BuildingDetails from "./pages/buildingdetails";
import FtsInverterDetails from "./NLCIC/FtsInverterDetails";
import Ftsshow from "./NLCIC/Ftsshow";

import Report from "./pages/Report";
import WmsReport from "./pages/wmsreport";
import Pgtreport from "./pages/Pgtreport";

export default function App() {
    return (
        <BrowserRouter>
            <Routes>

                {/* PUBLIC */}
                <Route path="/" element={<Login />} />

                {/* ADMIN DASHBOARD */}
                <Route
                    path="/dashboard"
                    element={
                        <ProtectedRoute allowedRoles={["admin"]}>
                            <Mainbuilding />
                        </ProtectedRoute>
                    }
                />

                {/* NLCIL BUILDING DASHBOARD */}
                <Route
                    path="/buildings"
                    element={
                        <ProtectedRoute allowedRoles={["admin", "building"]}>
                            <Buildings />
                        </ProtectedRoute>
                    }
                />

                {/* DEVICE DETAILS */}
                <Route
                    path="/device/:stationId"
                    element={
                        <ProtectedRoute allowedRoles={["admin", "building"]}>
                            <DeviceDashboard />
                        </ProtectedRoute>
                    }
                />

                {/* BUILDING DETAILS */}
                <Route
                    path="/building/:id"
                    element={
                        <ProtectedRoute allowedRoles={["admin", "building"]}>
                            <BuildingDetails />
                        </ProtectedRoute>
                    }
                />

                {/* OTHER CAMPUSES - ADMIN ONLY */}
                <Route
                    path="/nlcic"
                    element={
                        <ProtectedRoute allowedRoles={["admin"]}>
                            <Nlcic />
                        </ProtectedRoute>
                    }
                />

                <Route
                    path="/ntpl"
                    element={
                        <ProtectedRoute allowedRoles={["admin"]}>
                            <Ntpl />
                        </ProtectedRoute>
                    }
                />

                <Route
                    path="/nuppl"
                    element={
                        <ProtectedRoute allowedRoles={["admin"]}>
                            <Nuppl />
                        </ProtectedRoute>
                    }
                />

                <Route
                    path="/btps"
                    element={
                        <ProtectedRoute allowedRoles={["admin"]}>
                            <Btps />
                        </ProtectedRoute>
                    }
                />

                <Route
                    path="/type4"
                    element={
                        <ProtectedRoute allowedRoles={["admin"]}>
                            <Type4 />
                        </ProtectedRoute>
                    }
                />

                <Route
                    path="/type3"
                    element={
                        <ProtectedRoute allowedRoles={["admin"]}>
                            <Type3 />
                        </ProtectedRoute>
                    }
                />

                {/* REPORTS - ADMIN ONLY */}
                <Route
                    path="/report"
                    element={
                        <ProtectedRoute allowedRoles={["admin"]}>
                            <Report />
                        </ProtectedRoute>
                    }
                />

               <Route
    path="/pgreport"
    element={
        <ProtectedRoute allowedRoles={["admin", "building"]}>
            <Pgtreport />
        </ProtectedRoute>
    }
/>

                <Route
                    path="/wms-report"
                    element={
                        <ProtectedRoute allowedRoles={["admin"]}>
                            <WmsReport />
                        </ProtectedRoute>
                    }
                />

                {/* FTS - ADMIN ONLY */}
                <Route
                    path="/fts-inverter/:id"
                    element={
                        <ProtectedRoute allowedRoles={["admin"]}>
                            <FtsInverterDetails />
                        </ProtectedRoute>
                    }
                />

                <Route
                    path="/fts-show/:id"
                    element={
                        <ProtectedRoute allowedRoles={["admin"]}>
                            <Ftsshow />
                        </ProtectedRoute>
                    }
                />

                {/* UNKNOWN URL */}
                <Route path="*" element={<Navigate to="/" replace />} />

            </Routes>
        </BrowserRouter>
    );
}

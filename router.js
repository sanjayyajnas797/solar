const express = require("express");

const jwt = require("jsonwebtoken");

const router = express.Router();

const {

    getMainBuildingData,

    getSubBuildings,
      getTodayGenerationTest,

  getLast10DaysData,

    login,

    getWeather,

    getGraph,

    getReportData,

    getCampusReport,
     
    getCampusPgtSummary,
    
   getPgtInverterEnergy,

   getPgtReport,

   

   getNUPPLPgtReport,

   getNUPPLPgtStations,

   getNLCILPgtSummary,
getAllDeyeBuildingStartDates,
   getNUPPLPgtSummary,

   getBTPSPgtReport,
   getBTPSPgtStations,
   getBTPSPgtSummary,
   getAllNLCILPgtStations,
   
   getNTPLPgtStations,
   getNTPLPgtReport
   

} = require("./service");

const { getGIIStatus } = require("./mqtt");

const {
    getActiveAlerts
} = require("./alertService");

const db = require("./db");

const {
    authenticateToken,
    authorizeBuilding
} = require("./authMiddleware");


router.post("/login", (req, res) => {
    try {
        const token = login(
            req.body.email,
            req.body.password
        );

        const user = jwt.verify(
            token,
            process.env.JWT_SECRET || "mysecret"
        );

        res.json({
            success: true,
            token,
            user: {
                username: user.username,
                role: user.role,
                group: user.group,
                campus: user.campus || null
            }
        });

    } catch (err) {
        res.status(401).json({
            success: false,
            message: err.message
        });
    }
});


// ==========================================
// PROTECT ALL APIs AFTER LOGIN
// ==========================================
router.use(authenticateToken);

// Check access to one station/building
function authorizeStation(req, res, next) {
    if (req.user.role === "admin") {
        return next();
    }

    const stationId = String(
        req.params.stationId || req.params.id || ""
    );

    const allowedIds = (req.user.allowedStationIds || []).map(String);

    if (!stationId || !allowedIds.includes(stationId)) {
        return res.status(403).json({
            success: false,
            message: "You do not have access to this building"
        });
    }

    next();
}

// Building login can access NLCIL only.
// Admin retains access to all campuses.
function authorizeCampus(req, res, next) {
    if (req.user.role === "admin") {
        return next();
    }

    const campus = String(
        req.params.campus || req.query.campus || "NLCIL"
    ).trim().toUpperCase();

    if (req.user.campus !== campus || campus !== "NLCIL") {
        return res.status(403).json({
            success: false,
            message: "You do not have access to this campus"
        });
    }

    next();
}

// MAIN BUILDING

router.get("/main-building", async (req, res) => {
    try {
        if (req.user.role !== "admin") {
            return res.status(403).json({
                success: false,
                message: "Main building data is available only for admin"
            });
        }

        const data = await getMainBuildingData();
        return res.json(data);

    } catch (err) {
        return res.status(500).json({
            success: false,
            message: err.message
        });
    }
});


// SUB BUILDINGS
router.get(
    "/sub-buildings",
    async (req, res) => {
        try {
            const buildings = await getSubBuildings();

            // Admin sees all buildings
            if (req.user.role === "admin") {
                return res.json(buildings);
            }

            const allowedIds = (req.user.allowedStationIds || []).map(String);

            const filteredBuildings = buildings.filter(building => {
                const id = String(
                    building.stationId || building.id || ""
                );

                return allowedIds.includes(id);
            });

            return res.json(filteredBuildings);

        } catch (err) {
            console.error("SUB BUILDINGS ERROR:", err);

            res.status(500).json({
                success: false,
                message: err.message
            });
        }
    }
);

// GRAPH

// GRAPH

router.get(
    "/graph/:type/:stationId",authorizeStation,
    async (req, res) => {

        try {

            const data =
                await getGraph(
                    req.params.type,       // ✅ type first
                    req.params.stationId  // ✅ stationId second
                );

            res.json(data);

        }
        catch (err) {

            res.status(500).json({
                error: err.message
            });

        }

    }
);



// ================= CUSTOM DATE GRAPH =================

router.get(
    "/graph/:stationId",authorizeStation,
    async (req, res) => {
        try {

            const { stationId } = req.params;
            const { date } = req.query;

            const data =
                await getGraph(
                    "custom",      // 👈 new type
                    stationId,
                    date           // 👈 pass date
                );

            res.json(data);

        }
        catch (err) {

            res.status(500).json({
                error: err.message
            });

        }
    }
);













// WEATHER BY CAMPUS

router.get("/weather/:campus", authorizeCampus, async (req, res) => {
    try {
        const weather = await getWeather(req.params.campus);
        return res.json(weather);
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});


// ================= GII LIVE STATUS =================

router.get("/gii/latest", async (req, res) => {

    try {

        if (req.user.role !== "admin") {
    return res.status(403).json({
        success: false,
        message: "Live GII status is available only for admin"
    });
}

        const status = getGIIStatus();

        res.json(status);

    }
    catch (err) {

        console.error("GII LIVE ERROR:", err.message);

        res.status(500).json({
            error: err.message
        });

    }

});


// ================= LAST 10 DAYS =================
router.get(
  "/last10days/:stationId",authorizeStation,
  async (req, res) => {
    try {

      const data =
        await getLast10DaysData(
          req.params.stationId
        );

      res.json(data);

    } catch (err) {

      res.status(500).json({
        error: err.message
      });

    }
  }
);

// ================= CAMPUS CONSOLIDATED REPORT =================

router.get(
  "/report/campus/:campus",
  async (req, res) => {

    try {
        if (req.user.role !== "admin") {
    return res.status(403).json({
        success: false,
        message: "Campus consolidated report is available only for admin"
    });
}

      const { campus } = req.params;
      const { from, to } = req.query;

      console.log("=================================");
      console.log("CAMPUS REPORT");
      console.log("Campus :", campus);
      console.log("From   :", from);
      console.log("To     :", to);
      console.log("=================================");

      const data =
        await getCampusReport(
          campus,
          from,
          to
        );

      console.log(
        "Campus Report Result:",
        data
      );

      res.json(data);

    }
    catch (err) {

      console.error(
        "Campus Report Route Error:",
        err
      );

      res.status(500).json({
        error: err.message
      });

    }

  }
);


// ================= REPORT DATE RANGE =================

router.get(
  "/report/:stationId",authorizeStation,
  async (req, res) => {

    try {

      const { stationId } = req.params;

      const { from, to } = req.query;

      const data =
        await getReportData(
          stationId,
          from,
          to
        );

      res.json(data);

    }
    catch (err) {

      console.error(
        "Building Report Route Error:",
        err
      );

      res.status(500).json({
        error: err.message
      });

    }

  }
);

// ================= PGT INVERTER ENERGY =================

router.get(
    "/pgt/inverter-energy/:stationId",authorizeStation,
    async (req, res) => {

        try {

            const { stationId } = req.params;
            const { date } = req.query;

            if (!date) {

                return res.status(400).json({
                    error: "Date is required"
                });

            }

            const data =
                await getPgtInverterEnergy(
                    stationId,
                    date
                );

            res.json(data);

        }
        catch (err) {

            console.error(
                "PGT Inverter Energy Error:",
                err.message
            );

            res.status(500).json({
                error: err.message
            });

        }

    }
);

// ================= PGT COMBINED REPORT =================

router.get(
    "/pgt/report/:stationId",authorizeStation,
    async (req, res) => {

        try {

            const { stationId } =
                req.params;


           const {
    date,
    fromTime,
    toTime,
    source
} = req.query;


            // ================================
            // VALIDATE DATE
            // ================================

            if (!date) {

                return res.status(400).json({

                    error:
                        "Date is required"

                });

            }


          // ================================
// VALIDATE OPTIONAL TIME RANGE
// ================================

if (
    fromTime &&
    toTime &&
    fromTime >= toTime
) {

    return res.status(400).json({

        error:
            "To Time must be greater than From Time"

    });

}


            // ================================
            // GET PGT REPORT
            // ================================

           let data;

if (String(source).toUpperCase() === "SOLARMAN") {

    const stations =
        await getAllNLCILPgtStations();

    const station =
        stations.find(
            item =>
                String(item.stationId) ===
                    String(stationId) &&
                item.source === "SOLARMAN"
        );

    if (!station) {
        return res.status(404).json({
            error: "Solarman building not found"
        });
    }

    data =
        await getSolarmanPgtReport(
            station.stationId,
            station.buildingName,
            station.installedDcCapacity,
            date,
            fromTime,
            toTime
        );

} else {

    data =
        await getPgtReport(
            stationId,
            date,
            fromTime,
            toTime
        );
}


            // ================================
            // RESPONSE
            // ================================

            res.json(data);

        }
        catch (err) {

            console.error(
                "PGT Report Route Error:",
                err.message
            );


            res.status(500).json({

                error:
                    err.message

            });

        }

    }
);

// =====================================================
// PGT - BUILDING LIST BY CAMPUS
// =====================================================

router.get(
    "/pgt/stations",
    authorizeCampus,
    async (req, res) => {

        try {

            const campus =
                String(
                    req.query.campus || "NLCIL"
                )
                .trim()
                .toUpperCase();


            // =============================================
            // NLCIL
            // =============================================

            if (campus === "NLCIL") {
   const data = await getAllNLCILPgtStations();

if (req.user.role === "admin") {
    return res.json(data);
}

const allowedIds = (req.user.allowedStationIds || []).map(String);

const filtered = data.filter(item =>
    allowedIds.includes(String(item.stationId))
);

return res.json(filtered);
}


            // =============================================
            // NUPPL
            // =============================================

            if (campus === "NUPPL") {

                const data =
                    await getNUPPLPgtStations();

                return res.json(data);

            }

            // =============================================
// BTPS
// =============================================

if (campus === "BTPS") {

    const data =
        await getBTPSPgtStations();

    return res.json(data);
}

// =============================================
// NTPL
// =============================================

if (campus === "NTPL") {

    const data =
        await getNTPLPgtStations();

    return res.json(data);

}


            // =============================================
            // INVALID CAMPUS
            // =============================================

            return res.status(400).json({

                error:
                    "Invalid campus. Use NLCIL or NUPPL."

            });

        }

        catch (err) {

            console.error(
                "PGT Stations Route Error:",
                err.message
            );

            res.status(500).json({

                error:
                    err.message

            });

        }

    }
);


// =====================================================
// NUPPL PGT REPORT - SELECTED BUILDING
// =====================================================

router.get(
    "/pgt/nuppl/report/:stationId",authorizeStation,
    async (req, res) => {

        try {

            const {
                stationId
            } = req.params;


            const {
                date,
                fromTime,
                toTime
            } = req.query;


            // =============================================
            // VALIDATE STATION
            // =============================================

            if (!stationId) {

                return res.status(400).json({

                    error:
                        "Station ID is required"

                });

            }


            // =============================================
            // VALIDATE DATE
            // =============================================

            if (!date) {

                return res.status(400).json({

                    error:
                        "Date is required"

                });

            }

// =============================================
// VALIDATE OPTIONAL TIME RANGE
// =============================================

if (
    fromTime &&
    toTime &&
    fromTime >= toTime
) {

    return res.status(400).json({

        error:
            "To Time must be greater than From Time"

    });

}


            // =============================================
            // GET SELECTED NUPPL PGT
            // =============================================

            const data =
                await getNUPPLPgtReport(
                    date,
                    fromTime,
                    toTime,
                    stationId
                );


            // =============================================
            // RESPONSE
            // =============================================

            res.json(data);

        }

        catch (err) {

            console.error(
                "NUPPL PGT Report Route Error:",
                err.message
            );


            res.status(500).json({

                error:
                    err.message

            });

        }

    }
);

// =====================================================
// NLCIL PGT SUMMARY REPORT
// =====================================================

router.get(
    "/pgt/summary",
    async (req, res) => {

        try {
            if (req.user.role !== "admin") {
    return res.status(403).json({
        success: false,
        message: "Campus PGT summary is available only for admin"
    });
}

           const {
    campus,
    date,
    fromTime,
    toTime
} = req.query;


            // =============================================
            // VALIDATE DATE
            // =============================================

            if (!date) {

                return res.status(400).json({

                    error:
                        "Date is required"

                });

            }

// =============================================
// VALIDATE TIME RANGE
// NLCIL AND BTPS TIME OPTIONAL
// NUPPL TIME REQUIRED
// =============================================

const selectedCampus =
    String(campus || "NLCIL")
        .trim()
        .toUpperCase();

if (
    selectedCampus !== "BTPS" &&
    selectedCampus !== "NLCIL" &&
    (!fromTime || !toTime)
) {

    return res.status(400).json({
        error: "From Time and To Time are required"
    });

}


// =============================================
// VALIDATE TIME ORDER
// =============================================

if (
    fromTime &&
    toTime &&
    fromTime >= toTime
) {

    return res.status(400).json({
        error: "To Time must be greater than From Time"
    });

}

            // =============================================
            // GET NLCIL SUMMARY
            // =============================================

          


            // =============================================
            // RESPONSE
            // =============================================

         // =============================================
// GET PGT SUMMARY BY CAMPUS
// =============================================




// =============================================
// NLCIL
// =============================================

if (
    selectedCampus === "NLCIL"
) {

    const data =
        await getNLCILPgtSummary(
            date,
            fromTime,
            toTime
        );

    return res.json(data);
}


// =============================================
// NUPPL
// =============================================

if (
    selectedCampus === "NUPPL"
) {

    const data =
        await getNUPPLPgtSummary(
            date,
            fromTime,
            toTime
        );

    return res.json(data);
}

// =============================================
// BTPS
// =============================================

if (
    selectedCampus === "BTPS"
) {

    const data =
        await getBTPSPgtSummary(
            date,
            fromTime,
            toTime
        );

    return res.json(data);
}


// =============================================
// INVALID CAMPUS
// =============================================

return res.status(400).json({

    error:
        "Invalid campus. Use NLCIL or NUPPL."

});

        }

        catch (err) {

            console.error(
                "NLCIL PGT Summary Route Error:",
                err.message
            );


            res.status(500).json({

                error:
                    err.message

            });

        }

    }
);


// =====================================================
// BTPS PGT REPORT - SELECTED BUILDING
// =====================================================

router.get(
    "/pgt/btps/report/:stationId",authorizeStation,
    async (req, res) => {

        try {

            const {
                stationId
            } = req.params;

            const {
                date,
                fromTime,
                toTime
            } = req.query;


            // =============================================
            // VALIDATE STATION
            // =============================================

            if (!stationId) {

                return res.status(400).json({
                    error: "Station ID is required"
                });

            }


            // =============================================
            // VALIDATE DATE
            // =============================================

            if (!date) {

                return res.status(400).json({
                    error: "Date is required"
                });

            }


            // =============================================
// VALIDATE OPTIONAL TIME RANGE
// =============================================

if (
    fromTime &&
    toTime &&
    fromTime >= toTime
) {

    return res.status(400).json({
        error:
            "To Time must be greater than From Time"
    });

}

          
            // =============================================
            // GET BTPS PGT
            // =============================================

            const data =
                await getBTPSPgtReport(
                    date,
                    fromTime,
                    toTime,
                    stationId
                );


            // =============================================
            // RESPONSE
            // =============================================

            res.json(data);

        }

        catch (err) {

            console.error(
                "BTPS PGT Report Route Error:",
                err.message
            );

            res.status(500).json({
                error: err.message
            });

        }

    }
);

// ================= INVERTER ALERTS =================

router.get("/alerts", async (req, res) => {

    try {

        // ============================================
        // 1. EXISTING ACTIVE INVERTER ALERTS
        // ============================================

        const alerts = getActiveAlerts();

        // Copy existing alerts
        const finalAlerts = [...alerts];


        // ============================================
        // 2. GET ALL CAMPUS BUILDINGS
        // ============================================

        const buildings = await getSubBuildings();


        // ============================================
        // 3. FIND ALL OFFLINE BUILDINGS
        // ============================================

        const offlineBuildings =
            buildings.filter(
                building =>
                    String(building.status)
                        .toUpperCase() === "OFFLINE"
            );


        // ============================================
        // 4. ADD MISSING OFFLINE BUILDINGS
        // ============================================

        for (const building of offlineBuildings) {

            // Check whether this building already
            // has an active inverter alert

            const alreadyAlerted =
                finalAlerts.some(
                    alert =>
                        String(alert.stationId) ===
                            String(
                                building.stationId ||
                                building.id
                            )
                );


            // Already present → don't duplicate
            if (alreadyAlerted) {
                continue;
            }


            // ========================================
            // CREATE DISPLAY ALERT FOR OFFLINE BUILDING
            // ========================================

            finalAlerts.push({

                id:
                    `BUILDING_OFFLINE_${building.stationId || building.id}`,

                type:
                    "INVERTER_OFFLINE",

                severity:
                    "CRITICAL",

                stationId:
                    building.stationId ||
                    building.id,

                buildingName:
                    building.name,

                campus:
                    building.campus || "OTHERS",

                inverterName:
                    "INVERTER",

                deviceSn:
                    null,

                message:
                    `Inverter is offline at ${building.name}`,

                reason:
                    "No inverter data received for more than 8 minutes",

                detectedAt:
                    new Date().toISOString(),

                status:
                    "ACTIVE"

            });

        }


         const visibleAlerts = req.user.role === "admin"
    ? finalAlerts
    : finalAlerts.filter(alert =>
        (req.user.allowedStationIds || []).map(String)
            .includes(String(alert.stationId))
    );

        // ============================================
        // 5. SORT
        // ============================================

        visibleAlerts.sort(
            (a, b) =>
                new Date(b.detectedAt) -
                new Date(a.detectedAt)
        );


        // ============================================
        // 6. RESPONSE
        // ============================================

       res.json({
    success: true,
    count: visibleAlerts.length,
    alerts: visibleAlerts
});


    }
    catch (error) {

        console.error(
            "Alert API error:",
            error
        );

        res.status(500).json({

            success:
                false,

            message:
                "Failed to fetch alerts"

        });

    }

});

// =====================================================
// NTPL PGT REPORT - SELECTED BUILDING
// =====================================================

router.get(
    "/pgt/ntpl/report/:stationId",authorizeStation,
    async (req, res) => {

        try {

            const {
                stationId
            } = req.params;


            const {
                date,
                fromTime,
                toTime
            } = req.query;


            // =============================================
            // VALIDATE STATION
            // =============================================

            if (!stationId) {

                return res.status(400).json({

                    error:
                        "Station ID is required"

                });

            }


            // =============================================
            // VALIDATE DATE
            // =============================================

            if (!date) {

                return res.status(400).json({

                    error:
                        "Date is required"

                });

            }


          
            // =============================================
            // VALIDATE OPTIONAL TIME RANGE
            // =============================================

            if (
                fromTime &&
                toTime &&
                fromTime >= toTime
            ) {

                return res.status(400).json({

                    error:
                        "To Time must be greater than From Time"

                });

            }


            // =============================================
            // GET NTPL PGT REPORT
            // =============================================

            const data =
                await getNTPLPgtReport(
                    date,
                    fromTime,
                    toTime,
                    stationId
                );


            // =============================================
            // RESPONSE
            // =============================================

            res.json(data);

        }
        catch (err) {

            console.error(
                "NTPL PGT Report Route Error:",
                err.message
            );


            res.status(500).json({

                error:
                    err.message

            });

        }

    }
);

// =====================================================
// CAMPUS PGT SUMMARY WITH GENERATION + PR + STATUS
// =====================================================

router.get(
    "/report/campus-pgt/:campus",
    async (req, res) => {

        try {
            if (req.user.role !== "admin") {
    return res.status(403).json({
        success: false,
        message: "Campus PGT summary is available only for admin"
    });

}

            const { campus } = req.params;
            const { date } = req.query;

            if (!date) {

                return res.status(400).json({
                    error: "Date is required"
                });

            }

           

            const data =
                await getCampusPgtSummary(
                    campus,
                    date,
                  
                );

            res.json(data);

        }
        catch (err) {

            console.error(
                "Campus PGT Summary Error:",
                err
            );

            res.status(500).json({
                error: err.message
            });

        }

    }
);



// ============================================
// DEYE BUILDING FIRST GENERATION DATE
// ============================================

router.get(
    "/deye/building-start-dates",
    async (req, res) => {

        try {
            if (req.user.role !== "admin") {
    return res.status(403).json({
        success: false,
        message: "Building start dates are available only for admin"
    });
}

            console.log(
                "Checking Deye building generation start dates..."
            );

            const data =
                await getAllDeyeBuildingStartDates();

            return res.json({
                success: true,
                ...data
            });

        } catch (error) {

            console.error(
                "Deye Start Date Route Error:",
                error.message
            );

            return res.status(500).json({
                success: false,
                message: error.message
            });

        }
    }
);

// ============================================
// TEST TODAY GENERATION - ONLY TWO BUILDINGS
// ============================================

router.get("/test/today-generation", async (req, res) => {

    try {

        const stationIds = ["61858673", "62213591"];

        const results = await Promise.all(
            stationIds.map(id => getTodayGenerationTest(id))
        );

        return res.json({
            success: true,
            date: new Intl.DateTimeFormat("en-CA", {
                timeZone: "Asia/Kolkata",
                year: "numeric",
                month: "2-digit",
                day: "2-digit"
            }).format(new Date()),
            buildings: results
        });

    } catch (error) {

        console.error(
            "TODAY GENERATION TEST ROUTE ERROR:",
            error.response?.data || error.message
        );

        return res.status(500).json({
            success: false,
            message: error.message,
            details: error.response?.data || null
        });

    }

});


module.exports = router;
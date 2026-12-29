import express from "express";
import cors from "cors";

import { env } from "./config/env.js";
import { authRouter } from "./modules/auth/auth.routes.js";
import { auditRoutes } from "./modules/audit/audit.routes.js";
import { companiesRoutes } from "./modules/companies/companies.routes.js";
import { usersRoutes } from "./modules/users/users.routes.js";

import { errorMiddleware, notFoundMiddleware } from "./middlewares/error.middleware.js";
import { accessProfilesRoutes } from "./modules/access-profiles/access-profiles.routes.js";

import { providersRoutes } from "./modules/providers/providers.routes.js";
import { unitsRoutes } from "./modules/units/units.routes.js";
import { unitConnectivitiesRoutes } from "./modules/unit-connectivities/unit-connectivities.routes.js";
import { geocodingRoutes } from "./modules/geocoding/geocoding.routes.js";
import { templatesRoutes } from "./modules/templates/templates.routes.js";
import { formTemplatesRoutes } from "./modules/form-templates/form-templates.routes.js";
import { implementationsRoutes } from "./modules/implementations/implementations.routes.js";
import { activitiesRoutes } from "./modules/activities/activities.routes.js";
import { notificationsRoutes } from "./modules/notifications/notifications.routes.js";
import { ticketsRoutes } from "./modules/tickets/tickets.routes.js";
import { operationalMapRoutes } from "./modules/operational-map/operational-map.routes.js";
import { dashboardRoutes } from "./modules/dashboard/dashboard.routes.js";
import { reportsRoutes } from "./modules/reports/reports.routes.js";
import { helpRoutes } from "./modules/help/help.routes.js";
import { dailyReportsRoutes } from "./modules/daily-reports/daily-reports.routes.js";
import { healthRoutes } from "./modules/health/health.routes.js";
import { professionalFunctionsRoutes } from "./modules/professional-functions/professional-functions.routes.js";
import {
  corsOptions,
  originGuard,
  securityHeaders,
} from "./shared/security/http-security.js";

const app = express();

// IP real atrás de proxy reverso (rate limit do login). Desligado por padrão.
app.set("trust proxy", env.trustProxy);
app.disable("x-powered-by");

app.use(securityHeaders());
app.use(cors(corsOptions()));
app.use(originGuard());

// Importação de cronograma envia até 500 linhas (CSV de até 2 MB) como JSON.
app.use(express.json({ limit: "4mb" }));

app.use("/api/v1/health", healthRoutes);
app.use("/api/v1/auth", authRouter);
app.use("/api/v1/companies", companiesRoutes);
app.use("/api/v1/users", usersRoutes);
app.use("/api/v1/access-profiles", accessProfilesRoutes);
app.use("/api/v1/providers", providersRoutes);
app.use("/api/v1/units", unitsRoutes);
app.use("/api/v1/unit-connectivities", unitConnectivitiesRoutes);
app.use("/api/v1/geocoding", geocodingRoutes);
app.use("/api/v1/templates", templatesRoutes);
app.use("/api/v1/form-templates", formTemplatesRoutes);
app.use("/api/v1/implementations", implementationsRoutes);
app.use("/api/v1/activities", activitiesRoutes);
app.use("/api/v1/notifications", notificationsRoutes);
app.use("/api/v1/tickets", ticketsRoutes);
app.use("/api/v1/operational-map", operationalMapRoutes);
app.use("/api/v1/dashboard", dashboardRoutes);
app.use("/api/v1/reports", reportsRoutes);
app.use("/api/v1/help", helpRoutes);
app.use("/api/v1/daily-reports", dailyReportsRoutes);
app.use("/api/v1/audit-logs", auditRoutes);
app.use("/api/v1/professional-functions", professionalFunctionsRoutes);
app.use(notFoundMiddleware);
app.use(errorMiddleware);

export { app };

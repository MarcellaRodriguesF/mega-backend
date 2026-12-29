import { businessTodayIso } from "../../shared/dates/business-date.js";
import type { Request, Response } from "express";

import { ApiError } from "../../shared/http/api-error.js";
import { successResponse } from "../../shared/http/api-response.js";
import { buildContentDisposition } from "../../shared/storage/content-disposition.js";
import { DashboardService } from "../dashboard/dashboard.service.js";
import { renderReportPdf } from "./reports.pdf.js";
import { ReportsService, reportQuerySchema } from "./reports.service.js";
import { renderReportXlsx } from "./reports.xlsx.js";

function actor(req: Request) {
  if (!req.user) throw new ApiError("Usuário não autenticado.", 401, "AUTH_TOKEN_MISSING");
  return req.user;
}

function fileName(key: string, extension: string) {
  return `relatorio-${key}-${businessTodayIso()}.${extension}`;
}

export class ReportsController {
  private readonly service = new ReportsService();
  private readonly dashboard = new DashboardService();

  catalog = async (req: Request, res: Response) => {
    const data = await this.service.catalog(actor(req));
    return successResponse(res, data, "Catálogo de relatórios carregado com sucesso.");
  };

  filterOptions = async (_req: Request, res: Response) => {
    const data = await this.dashboard.filterOptions();
    return successResponse(res, data, "Opções de filtro carregadas com sucesso.");
  };

  run = async (req: Request, res: Response) => {
    const data = await this.service.run(actor(req), String(req.params.key), reportQuerySchema.parse(req.query));
    return successResponse(res, data, "Relatório gerado com sucesso.");
  };

  exportPdf = async (req: Request, res: Response) => {
    const executed = await this.service.execute(actor(req), String(req.params.key), reportQuerySchema.parse(req.query));
    res.status(200);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", buildContentDisposition("attachment", fileName(executed.definition.key, "pdf")));
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Access-Control-Expose-Headers", "Content-Disposition");
    await renderReportPdf(executed, res);
  };

  exportXlsx = async (req: Request, res: Response) => {
    const executed = await this.service.execute(actor(req), String(req.params.key), reportQuerySchema.parse(req.query));
    const buffer = renderReportXlsx(executed);
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", buildContentDisposition("attachment", fileName(executed.definition.key, "xlsx")));
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Access-Control-Expose-Headers", "Content-Disposition");
    return res.status(200).send(buffer);
  };
}

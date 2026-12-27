import type { Prisma } from "../../generated/prisma/client.js";

import {
  DAILY_REPORT_ACTIVITY_STATUS_LABEL,
  DAILY_REPORT_STATUS_LABEL,
  computeProgress,
  describeReportDate,
  groupPhotos,
  numberActivities,
  type DailyReportActivityStatus,
  type DailyReportStatus,
} from "./daily-reports.rules.js";

/** Consulta completa do diário: detalhe, snapshot de aprovação e PDF usam o mesmo formato. */
export const dailyReportFullInclude = {
  implementation: {
    select: {
      id: true,
      name: true,
      status: true,
      unitName: true,
      companyTradeName: true,
      responsibleUserId: true,
      company: { select: { id: true, tradeName: true, corporateName: true } },
      unit: { select: { id: true, name: true } },
    },
  },
  labor: { orderBy: [{ sortOrder: "asc" }, { id: "asc" }] },
  activities: {
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    include: { activity: { select: { id: true, name: true, status: true, stage: { select: { id: true, name: true } } } } },
  },
  photos: { where: { deletedAt: null }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }] },
} satisfies Prisma.DailyReportInclude;

export type DailyReportFull = Prisma.DailyReportGetPayload<{ include: typeof dailyReportFullInclude }>;

const toNumber = (value: Prisma.Decimal | number | null | undefined) => (value === null || value === undefined ? null : Number(value));
const isoDate = (value: Date) => value.toISOString().slice(0, 10);

export function presentLabor(item: DailyReportFull["labor"][number]) {
  return {
    id: item.id,
    role: item.role,
    quantity: item.quantity,
    userId: item.userId,
    providerId: item.providerId,
    professionalName: item.professionalName,
    companyName: item.companyName,
    notes: item.notes,
  };
}

export function presentPhoto(photo: DailyReportFull["photos"][number]) {
  return {
    id: photo.id,
    dailyReportActivityId: photo.dailyReportActivityId,
    locationLabel: photo.locationLabel,
    caption: photo.caption,
    takenAt: photo.takenAt?.toISOString() ?? null,
    mimeType: photo.mimeType,
    sizeBytes: photo.sizeBytes,
    width: photo.width,
    height: photo.height,
    sortOrder: photo.sortOrder,
    uploadedById: photo.uploadedById,
    uploaderName: photo.uploaderName,
    createdAt: photo.createdAt.toISOString(),
  };
}

/** Conteúdo do diário (sem ações): é o que fica congelado em cada aprovação. */
export function presentDailyReportContent(report: DailyReportFull) {
  const date = describeReportDate(report.reportDate);
  const status = report.status as DailyReportStatus;
  const activities = numberActivities(
    report.activities.map((item) => {
      const plannedQuantity = toNumber(item.plannedQuantity);
      const executedQuantity = toNumber(item.executedQuantity);
      const activityStatus = item.status as DailyReportActivityStatus;
      return {
        id: item.id,
        parentId: item.parentId,
        activityId: item.activityId,
        activityName: item.activityName,
        plannedActivity: item.activity
          ? { id: item.activity.id, name: item.activity.name, status: item.activity.status, stageName: item.activity.stage?.name ?? null }
          : null,
        name: item.name,
        description: item.description,
        status: activityStatus,
        statusLabel: DAILY_REPORT_ACTIVITY_STATUS_LABEL[activityStatus],
        plannedQuantity,
        executedQuantity,
        unit: item.unit,
        progressPercent: toNumber(item.progressPercent) ?? 0,
        progressManual: item.progressManual,
        computedProgress: computeProgress({ status: activityStatus, plannedQuantity, executedQuantity }),
        notes: item.notes,
      };
    }),
  );
  const photos = report.photos.map(presentPhoto);
  const groups = groupPhotos(
    activities.map((activity) => ({ id: activity.id, parentId: activity.parentId, name: activity.name })),
    report.photos,
  ).map((group) => ({ key: group.key, title: group.title, photoIds: group.photos.map((photo) => photo.id) }));
  const company = report.implementation.company;

  return {
    id: report.id,
    number: report.number,
    reportDate: isoDate(report.reportDate),
    reportDateLong: date.long,
    weekday: date.weekday,
    status,
    statusLabel: DAILY_REPORT_STATUS_LABEL[status],
    revision: report.revision,
    implementation: {
      id: report.implementation.id,
      name: report.implementation.name,
      status: report.implementation.status,
      unitName: report.implementation.unit?.name ?? report.implementation.unitName,
      company: company
        ? { id: company.id, name: company.corporateName?.trim() || company.tradeName, tradeName: company.tradeName }
        : report.implementation.companyTradeName
          ? { id: null, name: report.implementation.companyTradeName, tradeName: report.implementation.companyTradeName }
          : null,
    },
    weather: {
      morning: report.morningConditionId
        ? { conditionId: report.morningConditionId, name: report.morningConditionName ?? "", workable: report.morningWorkable ?? true }
        : null,
      afternoon: report.afternoonConditionId
        ? { conditionId: report.afternoonConditionId, name: report.afternoonConditionName ?? "", workable: report.afternoonWorkable ?? true }
        : null,
      notes: report.weatherNotes,
    },
    notes: report.notes,
    createdBy: { id: report.createdById, name: report.createdByName },
    createdAt: report.createdAt.toISOString(),
    submittedAt: report.submittedAt?.toISOString() ?? null,
    approvedBy: report.approvedByName ? { id: report.approvedById, name: report.approvedByName } : null,
    approvedAt: report.approvedAt?.toISOString() ?? null,
    rejectedReason: report.status === "REJECTED" ? report.rejectedReason : null,
    labor: report.labor.map(presentLabor),
    activities,
    photos,
    photoGroups: groups,
    totals: {
      workers: report.labor.reduce((sum, item) => sum + item.quantity, 0),
      activities: activities.length,
      photos: photos.length,
    },
  };
}

export type DailyReportContent = ReturnType<typeof presentDailyReportContent>;

-- Autor do início e da conclusão das atividades (Etapa D da preparação do piloto).
-- Somente aditiva: duas colunas opcionais (nulas para o histórico existente;
-- datas já existem em started_at/completed_at). ON DELETE SET NULL preserva a
-- atividade se o usuário for removido.

-- AlterTable
ALTER TABLE "activities" ADD COLUMN     "completed_by_id" UUID,
ADD COLUMN     "started_by_id" UUID;

-- CreateIndex
CREATE INDEX "activities_started_by_id_idx" ON "activities"("started_by_id");

-- CreateIndex
CREATE INDEX "activities_completed_by_id_idx" ON "activities"("completed_by_id");

-- AddForeignKey
ALTER TABLE "activities" ADD CONSTRAINT "activities_started_by_id_fkey" FOREIGN KEY ("started_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activities" ADD CONSTRAINT "activities_completed_by_id_fkey" FOREIGN KEY ("completed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

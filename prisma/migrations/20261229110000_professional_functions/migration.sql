-- Funções profissionais (Etapa B da preparação do piloto).
-- Cadastro dinâmico (não é enum), independente do perfil de acesso: não cria
-- nem concede permissões. Somente aditiva: tabela nova e coluna opcional em
-- users (nula para todos os usuários existentes). Nenhum dado é alterado.
-- ON DELETE RESTRICT: uma função vinculada a usuário não pode ser excluída.

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "professional_function_id" UUID;

-- CreateTable
CREATE TABLE "professional_functions" (
    "id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "name_key" VARCHAR(100) NOT NULL,
    "description" VARCHAR(500),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "professional_functions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "professional_functions_name_key_key" ON "professional_functions"("name_key");

-- CreateIndex
CREATE INDEX "professional_functions_is_active_name_idx" ON "professional_functions"("is_active", "name");

-- CreateIndex
CREATE INDEX "users_professional_function_id_idx" ON "users"("professional_function_id");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_professional_function_id_fkey" FOREIGN KEY ("professional_function_id") REFERENCES "professional_functions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


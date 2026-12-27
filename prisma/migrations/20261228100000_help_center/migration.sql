-- Central de Ajuda (28/12/2026): somente criação de tabelas e de uma permissão.
-- Nenhuma tabela existente é alterada.

-- CreateTable
CREATE TABLE "help_categories" (
    "id" UUID NOT NULL,
    "slug" VARCHAR(80) NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "description" VARCHAR(300),
    "icon" VARCHAR(40) NOT NULL DEFAULT 'book',
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "required_permission" VARCHAR(80),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "help_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "help_articles" (
    "id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "slug" VARCHAR(120) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "summary" VARCHAR(400) NOT NULL,
    "kind" VARCHAR(20) NOT NULL DEFAULT 'TUTORIAL',
    "keywords" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "context_keys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "content" JSONB NOT NULL DEFAULT '[]',
    "search_text" TEXT NOT NULL DEFAULT '',
    "status" VARCHAR(20) NOT NULL DEFAULT 'DRAFT',
    "required_permission" VARCHAR(80),
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "published_at" TIMESTAMP(3),
    "updated_by_id" UUID,
    "updated_by_name" VARCHAR(150),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "help_articles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "help_article_relations" (
    "article_id" UUID NOT NULL,
    "related_article_id" UUID NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "help_article_relations_pkey" PRIMARY KEY ("article_id","related_article_id")
);

-- CreateTable
CREATE TABLE "help_images" (
    "id" UUID NOT NULL,
    "storage_key" VARCHAR(255) NOT NULL,
    "file_name" VARCHAR(255) NOT NULL,
    "mime_type" VARCHAR(100) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "alt" VARCHAR(255),
    "seed_key" VARCHAR(120),
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "help_images_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "help_categories_slug_key" ON "help_categories"("slug");

-- CreateIndex
CREATE INDEX "help_categories_sort_order_idx" ON "help_categories"("sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "help_articles_slug_key" ON "help_articles"("slug");

-- CreateIndex
CREATE INDEX "help_articles_category_id_status_sort_order_idx" ON "help_articles"("category_id", "status", "sort_order");

-- CreateIndex
CREATE INDEX "help_articles_status_idx" ON "help_articles"("status");

-- CreateIndex
CREATE INDEX "help_article_relations_related_article_id_idx" ON "help_article_relations"("related_article_id");

-- CreateIndex
CREATE UNIQUE INDEX "help_images_seed_key_key" ON "help_images"("seed_key");

-- CreateIndex
CREATE INDEX "help_images_storage_key_idx" ON "help_images"("storage_key");

-- AddForeignKey
ALTER TABLE "help_articles" ADD CONSTRAINT "help_articles_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "help_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "help_article_relations" ADD CONSTRAINT "help_article_relations_article_id_fkey" FOREIGN KEY ("article_id") REFERENCES "help_articles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "help_article_relations" ADD CONSTRAINT "help_article_relations_related_article_id_fkey" FOREIGN KEY ("related_article_id") REFERENCES "help_articles"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Permissão de administração da documentação (leitura é livre para autenticados).
INSERT INTO "permissions" ("id", "code", "name", "description", "module", "created_at", "updated_at") VALUES
  (gen_random_uuid(), 'HELP_MANAGE', 'Gerenciar a Central de Ajuda', 'Permite criar, editar, publicar, arquivar e organizar artigos, categorias e imagens da documentação', 'HELP', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

-- Perfis com TODAS as permissões anteriores (acesso total, na prática o
-- ADMINISTRADOR) recebem a nova; os demais são configurados pela tela de perfis.
INSERT INTO "profile_permissions" ("id", "access_profile_id", "permission_id", "created_at")
SELECT gen_random_uuid(), ap."id", np."id", CURRENT_TIMESTAMP
FROM "access_profiles" ap
CROSS JOIN "permissions" np
WHERE np."code" = 'HELP_MANAGE'
  AND NOT EXISTS (
    SELECT 1
    FROM "permissions" p
    WHERE p."code" <> 'HELP_MANAGE'
      AND NOT EXISTS (
        SELECT 1 FROM "profile_permissions" pp
        WHERE pp."access_profile_id" = ap."id" AND pp."permission_id" = p."id"
      )
  )
ON CONFLICT ("access_profile_id", "permission_id") DO NOTHING;

-- Integrity rules that Prisma's schema language cannot express.

-- Team members always belong to exactly one managing admin; admins never do.
ALTER TABLE "users" ADD CONSTRAINT "users_role_manager_check"
  CHECK (("role" = 'TEAM_MEMBER') = ("managed_by_id" IS NOT NULL));

-- A photo row always describes a non-empty file.
ALTER TABLE "photos" ADD CONSTRAINT "photos_size_bytes_check"
  CHECK ("size_bytes" > 0);

-- A published gallery must be protected by a PIN and have a publish time.
ALTER TABLE "galleries" ADD CONSTRAINT "galleries_published_requires_pin_check"
  CHECK ("status" <> 'PUBLISHED' OR ("pin_hash" IS NOT NULL AND "published_at" IS NOT NULL));

ALTER TABLE "galleries" ADD CONSTRAINT "galleries_pin_version_check"
  CHECK ("pin_version" >= 0);

ALTER TABLE "access_rate_limits" ADD CONSTRAINT "access_rate_limits_count_check"
  CHECK ("count" >= 0);

-- Row-level security: enabled with no policies, so Supabase's Data API
-- (anon / authenticated roles) can read or write nothing. The application
-- connects as the table owner through Prisma, which RLS does not restrict.
ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "accounts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "verifications" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "rate_limits" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "event_members" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "photos" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "galleries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "gallery_photos" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "access_rate_limits" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "_prisma_migrations" ENABLE ROW LEVEL SECURITY;

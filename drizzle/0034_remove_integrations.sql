DROP TABLE "square_connections" CASCADE;--> statement-breakpoint
DROP TABLE "square_description_drafts" CASCADE;--> statement-breakpoint
DROP TABLE "square_product_links" CASCADE;--> statement-breakpoint
ALTER TABLE "website_plans" DROP COLUMN "platform";--> statement-breakpoint
ALTER TABLE "website_plans" DROP COLUMN "setup_done";--> statement-breakpoint
ALTER TABLE "website_plans" DROP COLUMN "more_options";--> statement-breakpoint
ALTER TABLE "website_plans" DROP COLUMN "explanations";--> statement-breakpoint
ALTER TABLE "website_plans" DROP COLUMN "existing_site";
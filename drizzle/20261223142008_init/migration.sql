CREATE TYPE "ad_event_type" AS ENUM('impression', 'click');--> statement-breakpoint
CREATE TYPE "ad_status" AS ENUM('live', 'paused', 'draft');--> statement-breakpoint
CREATE TYPE "attribute_type" AS ENUM('text', 'number', 'select', 'boolean');--> statement-breakpoint
CREATE TYPE "chapa_mode" AS ENUM('test', 'live');--> statement-breakpoint
CREATE TYPE "chapa_source" AS ENUM('initialize', 'verify', 'webhook', 'callback');--> statement-breakpoint
CREATE TYPE "chapa_status" AS ENUM('success', 'pending', 'failed/cancelled', 'refunded', 'reversed');--> statement-breakpoint
CREATE TYPE "discount_kind" AS ENUM('percent', 'fixed');--> statement-breakpoint
CREATE TYPE "export_status" AS ENUM('queued', 'running', 'ready', 'failed');--> statement-breakpoint
CREATE TYPE "fulfillment_type" AS ENUM('Delivery', 'In-store pickup');--> statement-breakpoint
CREATE TYPE "listing_event_name" AS ENUM('listing_impression', 'listing_click', 'listing_compare', 'add_to_cart', 'checkout_start');--> statement-breakpoint
CREATE TYPE "locale_code" AS ENUM('en', 'am', 'om');--> statement-breakpoint
CREATE TYPE "login_result" AS ENUM('success', 'failed', 'locked', 'disabled');--> statement-breakpoint
CREATE TYPE "media_kind" AS ENUM('product', 'brand', 'ad', 'category', 'receipt', 'staff_avatar', 'customer_avatar');--> statement-breakpoint
CREATE TYPE "notification_kind" AS ENUM('order', 'payment', 'stock', 'match', 'system');--> statement-breakpoint
CREATE TYPE "oauth_provider" AS ENUM('google');--> statement-breakpoint
CREATE TYPE "order_event_type" AS ENUM('placed', 'paid', 'payment-failed', 'confirmed', 'packed', 'dispatched', 'delivered', 'not-delivered', 'cancelled', 'refund-requested', 'refunded', 'edited', 'note');--> statement-breakpoint
CREATE TYPE "order_stage" AS ENUM('new', 'confirmed', 'packed', 'dispatched', 'delivered', 'cancelled');--> statement-breakpoint
CREATE TYPE "payment_method" AS ENUM('CHAPA', 'TELEBIRR', 'BANK_TRANSFER', 'COD');--> statement-breakpoint
CREATE TYPE "payment_status" AS ENUM('pending', 'success', 'failed', 'awaiting_verification', 'refunded', 'reversed');--> statement-breakpoint
CREATE TYPE "product_condition" AS ENUM('New', 'Refurbished', 'Used');--> statement-breakpoint
CREATE TYPE "product_status" AS ENUM('active', 'draft', 'hidden', 'archived');--> statement-breakpoint
CREATE TYPE "quote_status" AS ENUM('new', 'quoted', 'accepted', 'closed');--> statement-breakpoint
CREATE TYPE "refund_status" AS ENUM('requested', 'refunded', 'rejected');--> statement-breakpoint
CREATE TYPE "reservation_status" AS ENUM('held', 'consumed', 'released');--> statement-breakpoint
CREATE TYPE "review_status" AS ENUM('published', 'hidden');--> statement-breakpoint
CREATE TYPE "shipment_event_type" AS ENUM('assigned', 'dispatched', 'delivered', 'failed', 'returned_to_packed', 'note');--> statement-breakpoint
CREATE TYPE "shipment_status" AS ENUM('assigned', 'in_transit', 'delivered', 'failed', 'cancelled');--> statement-breakpoint
CREATE TYPE "sms_template_kind" AS ENUM('order_placed', 'payment_confirmed', 'dispatched');--> statement-breakpoint
CREATE TYPE "staff_role" AS ENUM('SUPER_ADMIN', 'CATALOG', 'FINANCE', 'DISPATCH');--> statement-breakpoint
CREATE TYPE "stock_reason" AS ENUM('Received', 'Returned', 'Damaged', 'Count correction', 'Product edit', 'Order', 'Order cancelled');--> statement-breakpoint
CREATE TYPE "term_status" AS ENUM('active', 'hidden');--> statement-breakpoint
CREATE TYPE "user_kind" AS ENUM('customer', 'staff');--> statement-breakpoint
CREATE TABLE "customer_addresses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"customer_id" uuid NOT NULL,
	"label" text NOT NULL,
	"recipient_name" text NOT NULL,
	"phone" text NOT NULL,
	"zone_id" uuid,
	"address" text NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "customer_email_verifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"customer_id" uuid NOT NULL,
	"email" text NOT NULL,
	"token_hash" text NOT NULL UNIQUE,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "customer_oauth_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"customer_id" uuid NOT NULL,
	"provider" "oauth_provider" NOT NULL,
	"provider_sub" varchar(255) NOT NULL,
	"email" text,
	"email_verified" boolean DEFAULT false NOT NULL,
	"name" text,
	"given_name" text,
	"family_name" text,
	"picture_url" text,
	"locale" text,
	"hosted_domain" text,
	"raw_claims" jsonb,
	"last_login_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "customer_password_resets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"customer_id" uuid NOT NULL,
	"token_hash" text NOT NULL UNIQUE,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"requested_ip" inet,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "customer_preferences" (
	"customer_id" uuid PRIMARY KEY,
	"locale" "locale_code" DEFAULT 'en'::"locale_code" NOT NULL,
	"marketing_sms" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "customer_tags" (
	"customer_id" uuid,
	"tag" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_tags_pkey" PRIMARY KEY("customer_id","tag")
);
--> statement-breakpoint
CREATE TABLE "customers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"phone" text,
	"full_name" text NOT NULL,
	"email" text,
	"email_verified_at" timestamp with time zone,
	"password_hash" text,
	"avatar_url" text,
	"blocked" boolean DEFAULT false NOT NULL,
	"blocked_reason" text,
	"note" text,
	"last_order_at" timestamp with time zone,
	"last_zone_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customers_email_lowercase" CHECK ("email" = lower("email"))
);
--> statement-breakpoint
CREATE TABLE "guest_identities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"guest_token_hash" text NOT NULL UNIQUE,
	"customer_id" uuid,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"locale" "locale_code"
);
--> statement-breakpoint
CREATE TABLE "login_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"user_kind" "user_kind" NOT NULL,
	"user_id" uuid,
	"email" text,
	"provider" text NOT NULL,
	"result" "login_result" NOT NULL,
	"ip" inet,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "login_events_provider_check" CHECK ("provider" in ('password', 'google'))
);
--> statement-breakpoint
CREATE TABLE "permissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"code" text NOT NULL UNIQUE,
	"name" text NOT NULL,
	"area" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "role_permissions" (
	"role_id" uuid,
	"permission_id" uuid,
	CONSTRAINT "role_permissions_pkey" PRIMARY KEY("role_id","permission_id")
);
--> statement-breakpoint
CREATE TABLE "roles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"code" "staff_role" NOT NULL UNIQUE,
	"name" text NOT NULL,
	"description" text
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"user_kind" "user_kind" NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL UNIQUE,
	"expires_at" timestamp with time zone NOT NULL,
	"absolute_expires_at" timestamp with time zone,
	"ip" inet,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "staff_password_resets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"staff_user_id" uuid NOT NULL,
	"token_hash" text NOT NULL UNIQUE,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"requested_ip" inet,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "staff_users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"full_name" text NOT NULL,
	"email" text NOT NULL UNIQUE,
	"password_hash" text NOT NULL,
	"role" "staff_role" NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"last_login_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staff_users_email_lowercase" CHECK ("email" = lower("email"))
);
--> statement-breakpoint
CREATE TABLE "attribute_options" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"attribute_id" uuid NOT NULL,
	"value" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "attributes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"name" text NOT NULL,
	"name_am" text,
	"slug" text NOT NULL UNIQUE,
	"type" "attribute_type" NOT NULL,
	"unit" text,
	"required" boolean DEFAULT false NOT NULL,
	"filterable" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "brands" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"name" text NOT NULL,
	"name_am" text,
	"name_om" text,
	"slug" text NOT NULL UNIQUE,
	"logo_media_id" uuid,
	"logo_url" text,
	"website" text,
	"country" text,
	"description" text,
	"status" "term_status" DEFAULT 'active'::"term_status" NOT NULL,
	"featured" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"parent_id" uuid,
	"name" text NOT NULL,
	"name_am" text,
	"name_om" text,
	"short_label" text,
	"slug" text NOT NULL UNIQUE,
	"description" text,
	"featured_image_media_id" uuid,
	"featured_title" text,
	"featured_href" text,
	"status" "term_status" DEFAULT 'active'::"term_status" NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "categories_not_own_parent" CHECK ("parent_id" <> "id")
);
--> statement-breakpoint
CREATE TABLE "category_attributes" (
	"category_id" uuid,
	"attribute_id" uuid,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"required_override" boolean,
	CONSTRAINT "category_attributes_pkey" PRIMARY KEY("category_id","attribute_id")
);
--> statement-breakpoint
CREATE TABLE "category_nav_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"category_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"section_title" text,
	"label" text NOT NULL,
	"blurb" text,
	"query" text,
	"href" text,
	"image_media_id" uuid,
	"brand_id" uuid,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "category_nav_items_kind_check" CHECK ("kind" in ('child', 'recommended', 'brand', 'section_item'))
);
--> statement-breakpoint
CREATE TABLE "product_accessories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"product_id" uuid NOT NULL,
	"label" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "product_attribute_values" (
	"product_id" uuid,
	"attribute_id" uuid,
	"value" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_attribute_values_pkey" PRIMARY KEY("product_id","attribute_id")
);
--> statement-breakpoint
CREATE TABLE "product_extra_specs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"product_id" uuid NOT NULL,
	"label" text NOT NULL,
	"value" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "product_images" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"product_id" uuid NOT NULL,
	"media_id" uuid NOT NULL,
	"url" text NOT NULL,
	"alt" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "product_price_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"product_id" uuid NOT NULL,
	"variant_id" uuid,
	"price_etb" numeric(12,2) NOT NULL,
	"compare_etb" numeric(12,2) DEFAULT '0' NOT NULL,
	"cost_etb" numeric(12,2),
	"staff_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "product_tags" (
	"product_id" uuid,
	"tag" text,
	CONSTRAINT "product_tags_pkey" PRIMARY KEY("product_id","tag")
);
--> statement-breakpoint
CREATE TABLE "product_variants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"product_id" uuid NOT NULL,
	"name" text NOT NULL,
	"sku" text NOT NULL UNIQUE,
	"extra_etb" numeric(12,2) DEFAULT '0' NOT NULL,
	"stock_qty" integer DEFAULT 0 NOT NULL,
	"reserved_qty" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_variants_stock_check" CHECK ("stock_qty" >= 0),
	CONSTRAINT "product_variants_reserved_check" CHECK ("reserved_qty" >= 0)
);
--> statement-breakpoint
CREATE TABLE "products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"name" text NOT NULL,
	"name_am" text,
	"slug" text NOT NULL UNIQUE,
	"sku" text NOT NULL UNIQUE,
	"barcode" text,
	"brand_id" uuid,
	"category_id" uuid,
	"status" "product_status" DEFAULT 'draft'::"product_status" NOT NULL,
	"condition" "product_condition" DEFAULT 'New'::"product_condition" NOT NULL,
	"featured" boolean DEFAULT false NOT NULL,
	"badge" text,
	"short_description" text,
	"description" text,
	"price_etb" numeric(12,2) NOT NULL,
	"compare_etb" numeric(12,2) DEFAULT '0' NOT NULL,
	"cost_etb" numeric(12,2),
	"stock_qty" integer DEFAULT 0 NOT NULL,
	"reserved_qty" integer DEFAULT 0 NOT NULL,
	"low_stock_at" integer DEFAULT 3 NOT NULL,
	"allow_backorder" boolean DEFAULT false NOT NULL,
	"warranty_months" integer DEFAULT 0 NOT NULL,
	"weight_kg" numeric(8,3),
	"length_cm" numeric(8,2),
	"width_cm" numeric(8,2),
	"height_cm" numeric(8,2),
	"published_at" timestamp with time zone,
	"search_vector" tsvector GENERATED ALWAYS AS (setweight(to_tsvector('simple', coalesce(name, '')), 'A') || setweight(to_tsvector('simple', coalesce(sku, '')), 'A') || setweight(to_tsvector('simple', coalesce(short_description, '')), 'B') || setweight(to_tsvector('simple', coalesce(description, '')), 'C')) STORED NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "products_price_check" CHECK ("price_etb" >= 0),
	CONSTRAINT "products_compare_check" CHECK ("compare_etb" = 0 or "compare_etb" > "price_etb"),
	CONSTRAINT "products_cost_check" CHECK ("cost_etb" >= 0),
	CONSTRAINT "products_stock_check" CHECK ("stock_qty" >= 0),
	CONSTRAINT "products_reserved_check" CHECK ("reserved_qty" >= 0),
	CONSTRAINT "products_low_stock_check" CHECK ("low_stock_at" >= 0),
	CONSTRAINT "products_warranty_check" CHECK ("warranty_months" >= 0),
	CONSTRAINT "products_badge_length" CHECK (char_length("badge") <= 24)
);
--> statement-breakpoint
CREATE TABLE "sku_registry" (
	"sku" text PRIMARY KEY,
	"owner_kind" text NOT NULL,
	"owner_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sku_registry_owner_kind_check" CHECK ("owner_kind" in ('product', 'variant'))
);
--> statement-breakpoint
CREATE TABLE "stock_movements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"product_id" uuid NOT NULL,
	"variant_id" uuid,
	"product_name" text NOT NULL,
	"sku" text NOT NULL,
	"delta" integer NOT NULL,
	"quantity_after" integer NOT NULL,
	"reason" "stock_reason" NOT NULL,
	"note" text,
	"order_id" uuid,
	"staff_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_movements_delta_check" CHECK ("delta" <> 0),
	CONSTRAINT "stock_movements_quantity_check" CHECK ("quantity_after" >= 0)
);
--> statement-breakpoint
CREATE TABLE "stock_reservations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"order_id" uuid NOT NULL,
	"order_item_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"variant_id" uuid,
	"quantity" integer NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"status" "reservation_status" DEFAULT 'held'::"reservation_status" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_reservations_quantity_check" CHECK ("quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "cart_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"cart_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"variant_id" uuid,
	"quantity" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cart_items_line_key" UNIQUE NULLS NOT DISTINCT("cart_id","product_id","variant_id"),
	CONSTRAINT "cart_items_quantity_check" CHECK ("quantity" >= 1)
);
--> statement-breakpoint
CREATE TABLE "carts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"customer_id" uuid,
	"guest_id" uuid,
	"guest_token_hash" text,
	"currency" text DEFAULT 'ETB' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "carts_one_owner" CHECK (num_nonnulls("customer_id", "guest_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "compare_items" (
	"compare_list_id" uuid,
	"product_id" uuid,
	"sort_order" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "compare_items_pkey" PRIMARY KEY("compare_list_id","product_id"),
	CONSTRAINT "compare_items_sort_order_check" CHECK ("sort_order" between 1 and 3)
);
--> statement-breakpoint
CREATE TABLE "compare_lists" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"customer_id" uuid,
	"guest_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "compare_lists_one_owner" CHECK (num_nonnulls("customer_id", "guest_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "recently_viewed" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"customer_id" uuid,
	"guest_id" uuid,
	"product_id" uuid NOT NULL,
	"viewed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"view_count" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "recently_viewed_one_owner" CHECK (num_nonnulls("customer_id", "guest_id") = 1),
	CONSTRAINT "recently_viewed_count_check" CHECK ("view_count" >= 1)
);
--> statement-breakpoint
CREATE TABLE "wishlists" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"customer_id" uuid,
	"guest_id" uuid,
	"product_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wishlists_one_owner" CHECK (num_nonnulls("customer_id", "guest_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "couriers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"name" text NOT NULL,
	"phone" text NOT NULL,
	"vehicle" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "delivery_zones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"name" text NOT NULL,
	"region" text NOT NULL,
	"fee_etb" numeric(10,2) NOT NULL,
	"estimated_days" integer DEFAULT 1 NOT NULL,
	"cod_allowed" boolean DEFAULT false NOT NULL,
	"is_pickup" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "delivery_zones_fee_check" CHECK ("fee_etb" >= 0),
	CONSTRAINT "delivery_zones_days_check" CHECK ("estimated_days" >= 0)
);
--> statement-breakpoint
CREATE TABLE "order_edit_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"order_id" uuid NOT NULL,
	"staff_user_id" uuid NOT NULL,
	"before" jsonb NOT NULL,
	"after" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "order_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"order_id" uuid NOT NULL,
	"type" "order_event_type" NOT NULL,
	"detail" text,
	"is_private" boolean DEFAULT false NOT NULL,
	"staff_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "order_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"order_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"variant_id" uuid,
	"product_name" text NOT NULL,
	"variant_name" text,
	"sku" text NOT NULL,
	"quantity" integer NOT NULL,
	"unit_price_etb" numeric(12,2) NOT NULL,
	"compare_etb" numeric(12,2) DEFAULT '0' NOT NULL,
	"line_total_etb" numeric(12,2) NOT NULL,
	"stock_taken" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_items_quantity_check" CHECK ("quantity" >= 1),
	CONSTRAINT "order_items_unit_price_check" CHECK ("unit_price_etb" >= 0),
	CONSTRAINT "order_items_line_total_check" CHECK ("line_total_etb" = "unit_price_etb" * "quantity"),
	CONSTRAINT "order_items_stock_taken_check" CHECK ("stock_taken" between 0 and "quantity")
);
--> statement-breakpoint
CREATE TABLE "order_sequences" (
	"year" integer PRIMARY KEY,
	"last_value" integer NOT NULL,
	CONSTRAINT "order_sequences_last_value_check" CHECK ("last_value" >= 0)
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"order_number" text NOT NULL UNIQUE,
	"customer_id" uuid,
	"guest_id" uuid,
	"customer_name" text NOT NULL,
	"phone" text NOT NULL,
	"email" text,
	"zone_id" uuid NOT NULL,
	"delivery_zone_name" text NOT NULL,
	"delivery_region" text NOT NULL,
	"delivery_address" text NOT NULL,
	"fulfillment_type" "fulfillment_type" NOT NULL,
	"subtotal_etb" numeric(12,2) NOT NULL,
	"delivery_fee_etb" numeric(12,2) DEFAULT '0' NOT NULL,
	"discount_etb" numeric(12,2) DEFAULT '0' NOT NULL,
	"discount_code" text,
	"discount_id" uuid,
	"total_etb" numeric(12,2) NOT NULL,
	"stage" "order_stage" DEFAULT 'new'::"order_stage" NOT NULL,
	"payment_status" "payment_status" DEFAULT 'pending'::"payment_status" NOT NULL,
	"payment_method" "payment_method" NOT NULL,
	"reservation_expires_at" timestamp with time zone,
	"cod_collected_at" timestamp with time zone,
	"cod_collected_by" uuid,
	"placed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"confirmed_at" timestamp with time zone,
	"packed_at" timestamp with time zone,
	"dispatched_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	"locale" "locale_code" DEFAULT 'en'::"locale_code" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "orders_subtotal_check" CHECK ("subtotal_etb" >= 0),
	CONSTRAINT "orders_delivery_fee_check" CHECK ("delivery_fee_etb" >= 0),
	CONSTRAINT "orders_discount_check" CHECK ("discount_etb" >= 0 and "discount_etb" <= "subtotal_etb"),
	CONSTRAINT "orders_total_check" CHECK ("total_etb" = "subtotal_etb" + "delivery_fee_etb" - "discount_etb")
);
--> statement-breakpoint
CREATE TABLE "shipment_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"shipment_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"type" "shipment_event_type" NOT NULL,
	"detail" text,
	"staff_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shipments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"order_id" uuid NOT NULL,
	"courier_id" uuid,
	"courier_name" text NOT NULL,
	"courier_phone" text NOT NULL,
	"reference" text NOT NULL,
	"expected_on" date,
	"status" "shipment_status" DEFAULT 'assigned'::"shipment_status" NOT NULL,
	"is_current" boolean DEFAULT true NOT NULL,
	"dispatched_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"failed_at" timestamp with time zone,
	"failure_reason" text,
	"received_by" text,
	"staff_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bank_receipts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"payment_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"media_id" uuid NOT NULL,
	"payer_name" text,
	"bank_name" text,
	"transfer_reference" text,
	"amount_etb" numeric(12,2) NOT NULL,
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"decision" text DEFAULT 'pending' NOT NULL,
	"note" text,
	CONSTRAINT "bank_receipts_decision_check" CHECK ("decision" in ('pending', 'approved', 'rejected')),
	CONSTRAINT "bank_receipts_amount_check" CHECK ("amount_etb" > 0)
);
--> statement-breakpoint
CREATE TABLE "chapa_transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"payment_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"source" "chapa_source" NOT NULL,
	"event" text,
	"first_name" text,
	"last_name" text,
	"email" text,
	"mobile" text,
	"currency" text,
	"amount" text,
	"amount_etb" numeric(12,2),
	"charge" text,
	"charge_etb" numeric(12,2),
	"status" "chapa_status",
	"mode" "chapa_mode",
	"reference" text,
	"failure_reason" text,
	"chapa_created_at" timestamp with time zone,
	"chapa_updated_at" timestamp with time zone,
	"type" text,
	"tx_ref" text NOT NULL,
	"payment_method" text,
	"customization" jsonb,
	"meta" jsonb,
	"raw_payload" jsonb NOT NULL,
	"http_status" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chapa_webhook_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"event" text NOT NULL,
	"tx_ref" text,
	"reference" text,
	"signature_valid" boolean NOT NULL,
	"payload_hash" text NOT NULL,
	"payload" jsonb NOT NULL,
	"headers" jsonb,
	"processed_at" timestamp with time zone,
	"process_result" text,
	"payment_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chapa_webhook_events_result_check" CHECK ("process_result" in ('accepted', 'duplicate', 'rejected'))
);
--> statement-breakpoint
CREATE TABLE "payment_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"payment_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"staff_user_id" uuid,
	"chapa_success" boolean NOT NULL,
	"amount_matches" boolean NOT NULL,
	"currency_etb" boolean NOT NULL,
	"tx_ref_matches" boolean NOT NULL,
	"reference_unique" boolean NOT NULL,
	"all_passed" boolean NOT NULL,
	"detail" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_checks_all_passed_check" CHECK ("all_passed" = ("chapa_success" and "amount_matches" and "currency_etb" and "tx_ref_matches" and "reference_unique"))
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"order_id" uuid NOT NULL,
	"method" "payment_method" NOT NULL,
	"tx_ref" text NOT NULL UNIQUE,
	"amount_etb" numeric(12,2) NOT NULL,
	"currency" text DEFAULT 'ETB' NOT NULL,
	"status" "payment_status" DEFAULT 'pending'::"payment_status" NOT NULL,
	"gateway_reference" text,
	"gateway_method" text,
	"checkout_url" text,
	"receipt_media_id" uuid,
	"receipt_url" text,
	"verified_by" uuid,
	"verified_at" timestamp with time zone,
	"rejected_by" uuid,
	"rejected_at" timestamp with time zone,
	"reject_reason" text,
	"mode" "chapa_mode",
	"idempotency_key" text UNIQUE,
	"paid_at" timestamp with time zone,
	"failed_at" timestamp with time zone,
	"failure_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payments_amount_check" CHECK ("amount_etb" > 0)
);
--> statement-breakpoint
CREATE TABLE "refund_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"refund_id" uuid NOT NULL,
	"type" text NOT NULL,
	"detail" text,
	"staff_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "refund_events_type_check" CHECK ("type" in ('requested', 'refunded', 'rejected', 'note'))
);
--> statement-breakpoint
CREATE TABLE "refunds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"order_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"amount_etb" numeric(12,2) NOT NULL,
	"reason" text NOT NULL,
	"status" "refund_status" DEFAULT 'requested'::"refund_status" NOT NULL,
	"gateway_refund_id" text,
	"requested_by" uuid,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"refunded_by" uuid,
	"refunded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "refunds_amount_check" CHECK ("amount_etb" > 0)
);
--> statement-breakpoint
CREATE TABLE "telebirr_transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"payment_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"merchant_order_id" text NOT NULL UNIQUE,
	"telebirr_reference" text,
	"amount_etb" numeric(12,2) NOT NULL,
	"status" text NOT NULL,
	"raw_payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ad_daily_stats" (
	"ad_id" uuid,
	"day" date,
	"impressions" integer DEFAULT 0 NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "ad_daily_stats_pkey" PRIMARY KEY("ad_id","day")
);
--> statement-breakpoint
CREATE TABLE "ad_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"ad_id" uuid NOT NULL,
	"event_type" "ad_event_type" NOT NULL,
	"customer_id" uuid,
	"guest_id" uuid,
	"session_key" text,
	"page_path" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "campaign_daily_stats" (
	"campaign_id" uuid,
	"day" date,
	"visits" integer DEFAULT 0 NOT NULL,
	"orders" integer DEFAULT 0 NOT NULL,
	"sales_etb" numeric(12,2) DEFAULT '0' NOT NULL,
	CONSTRAINT "campaign_daily_stats_pkey" PRIMARY KEY("campaign_id","day")
);
--> statement-breakpoint
CREATE TABLE "campaign_touches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"session_key" text NOT NULL UNIQUE,
	"customer_id" uuid,
	"guest_id" uuid,
	"campaign_id" uuid,
	"utm_source" text,
	"utm_medium" text,
	"utm_campaign" text,
	"utm_content" text,
	"landing_url" text,
	"touched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "campaign_visits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"campaign_id" uuid,
	"session_key" text NOT NULL,
	"customer_id" uuid,
	"guest_id" uuid,
	"landing_url" text,
	"utm_source" text,
	"utm_medium" text,
	"utm_campaign" text NOT NULL,
	"utm_content" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "campaigns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"name" text NOT NULL,
	"source" text NOT NULL,
	"medium" text NOT NULL,
	"code" text NOT NULL UNIQUE,
	"landing_path" text DEFAULT '/' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "discount_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"code" text NOT NULL UNIQUE,
	"kind" "discount_kind" NOT NULL,
	"value" numeric(12,2) NOT NULL,
	"min_order_etb" numeric(12,2) DEFAULT '0' NOT NULL,
	"usage_limit" integer DEFAULT 0 NOT NULL,
	"used_count" integer DEFAULT 0 NOT NULL,
	"starts_on" date,
	"ends_on" date,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "discount_codes_code_uppercase" CHECK ("code" = upper("code")),
	CONSTRAINT "discount_codes_value_check" CHECK ("value" > 0 and ("kind" <> 'percent' or "value" <= 100)),
	CONSTRAINT "discount_codes_min_order_check" CHECK ("min_order_etb" >= 0),
	CONSTRAINT "discount_codes_usage_check" CHECK ("usage_limit" >= 0 and "used_count" >= 0),
	CONSTRAINT "discount_codes_window_check" CHECK ("ends_on" is null or "starts_on" is null or "ends_on" >= "starts_on")
);
--> statement-breakpoint
CREATE TABLE "discount_redemptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"discount_id" uuid NOT NULL,
	"order_id" uuid NOT NULL UNIQUE,
	"customer_id" uuid,
	"phone" text NOT NULL,
	"amount_etb" numeric(12,2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "discount_redemptions_amount_check" CHECK ("amount_etb" > 0)
);
--> statement-breakpoint
CREATE TABLE "hero_ads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"name" text NOT NULL,
	"kicker" text,
	"headline" text NOT NULL,
	"body" text,
	"button_label" text,
	"href" text,
	"image_media_id" uuid,
	"image_url" text,
	"status" "ad_status" DEFAULT 'draft'::"ad_status" NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"starts_on" date,
	"ends_on" date,
	"placement" text DEFAULT 'home_hero' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hero_ads_window_check" CHECK ("ends_on" is null or "starts_on" is null or "ends_on" >= "starts_on")
);
--> statement-breakpoint
CREATE TABLE "order_attributions" (
	"order_id" uuid PRIMARY KEY,
	"campaign_id" uuid,
	"utm_source" text,
	"utm_medium" text,
	"utm_campaign" text,
	"utm_content" text,
	"landing_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "listing_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"event_name" "listing_event_name" NOT NULL,
	"product_id" uuid,
	"customer_id" uuid,
	"guest_id" uuid,
	"session_key" text,
	"query" text,
	"placement" text,
	"payload" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "product_affinity" (
	"product_id" uuid,
	"related_product_id" uuid,
	"score" numeric(8,4) NOT NULL,
	"reason" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_affinity_pkey" PRIMARY KEY("product_id","related_product_id"),
	CONSTRAINT "product_affinity_not_self" CHECK ("product_id" <> "related_product_id"),
	CONSTRAINT "product_affinity_reason_check" CHECK ("reason" in ('same_category', 'co_view', 'co_purchase', 'staff_pin'))
);
--> statement-breakpoint
CREATE TABLE "product_rating_stats" (
	"product_id" uuid PRIMARY KEY,
	"rating_avg" numeric(3,2) DEFAULT '0' NOT NULL,
	"rating_count" integer DEFAULT 0 NOT NULL,
	"rating1" integer DEFAULT 0 NOT NULL,
	"rating2" integer DEFAULT 0 NOT NULL,
	"rating3" integer DEFAULT 0 NOT NULL,
	"rating4" integer DEFAULT 0 NOT NULL,
	"rating5" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "product_sales_stats" (
	"product_id" uuid PRIMARY KEY,
	"sold_qty" integer DEFAULT 0 NOT NULL,
	"order_count" integer DEFAULT 0 NOT NULL,
	"last_sold_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "recommendation_impressions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"customer_id" uuid,
	"guest_id" uuid,
	"source_product_id" uuid,
	"recommended_product_id" uuid NOT NULL,
	"slot" text NOT NULL,
	"clicked" boolean DEFAULT false NOT NULL,
	"added_to_cart" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "review_moderation_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"review_id" uuid NOT NULL,
	"from_status" "review_status" NOT NULL,
	"to_status" "review_status" NOT NULL,
	"staff_user_id" uuid NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"product_id" uuid NOT NULL,
	"customer_id" uuid,
	"order_id" uuid,
	"order_item_id" uuid,
	"customer_name" text NOT NULL,
	"phone" text,
	"rating" integer NOT NULL,
	"title" text,
	"comment" text NOT NULL,
	"verified_purchase" boolean DEFAULT false NOT NULL,
	"status" "review_status" DEFAULT 'published'::"review_status" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reviews_rating_check" CHECK ("rating" between 1 and 5)
);
--> statement-breakpoint
CREATE TABLE "search_hints" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"text" text NOT NULL,
	"locale" "locale_code" DEFAULT 'en'::"locale_code" NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "search_queries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"customer_id" uuid,
	"guest_id" uuid,
	"session_key" text,
	"query" text NOT NULL,
	"query_normalized" text NOT NULL,
	"result_count" integer,
	"clicked_product_id" uuid,
	"filters" jsonb,
	"locale" "locale_code",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "search_term_stats" (
	"query_normalized" text PRIMARY KEY,
	"display_query" text NOT NULL,
	"search_count" integer DEFAULT 0 NOT NULL,
	"click_count" integer DEFAULT 0 NOT NULL,
	"last_searched_at" timestamp with time zone,
	"is_pinned" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "quote_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"quote_id" uuid NOT NULL,
	"type" text NOT NULL,
	"detail" text,
	"staff_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quote_events_type_check" CHECK ("type" in ('created', 'quoted', 'accepted', 'closed', 'note'))
);
--> statement-breakpoint
CREATE TABLE "quote_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"quote_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"product_name" text NOT NULL,
	"quantity" integer NOT NULL,
	"unit_price_etb" numeric(12,2) NOT NULL,
	CONSTRAINT "quote_items_quantity_check" CHECK ("quantity" >= 1),
	CONSTRAINT "quote_items_unit_price_check" CHECK ("unit_price_etb" >= 0)
);
--> statement-breakpoint
CREATE TABLE "quote_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"company" text,
	"contact_name" text NOT NULL,
	"phone" text NOT NULL,
	"email" text,
	"need" text NOT NULL,
	"status" "quote_status" DEFAULT 'new'::"quote_status" NOT NULL,
	"internal_note" text,
	"quoted_total_etb" numeric(12,2),
	"customer_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quote_requests_total_check" CHECK ("quoted_total_etb" is null or "quoted_total_etb" >= 0)
);
--> statement-breakpoint
CREATE TABLE "warranty_lookups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"serial" text NOT NULL,
	"found" boolean NOT NULL,
	"ip" inet,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "warranty_units" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"serial" text NOT NULL UNIQUE,
	"order_id" uuid,
	"order_number" text,
	"order_item_id" uuid,
	"product_id" uuid,
	"product_name" text NOT NULL,
	"customer_name" text,
	"phone" text,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "warranty_units_window_check" CHECK ("ends_on" >= "starts_on")
);
--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"staff_user_id" uuid,
	"action" text NOT NULL,
	"entity" text NOT NULL,
	"entity_id" uuid,
	"before" jsonb,
	"after" jsonb,
	"ip" inet,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "media_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"kind" "media_kind" NOT NULL,
	"bucket" text NOT NULL,
	"object_key" text NOT NULL UNIQUE,
	"url" text DEFAULT '' NOT NULL,
	"mime_type" text NOT NULL,
	"byte_size" integer NOT NULL,
	"width" integer,
	"height" integer,
	"has_alpha" boolean DEFAULT false NOT NULL,
	"uploaded_by_kind" "user_kind",
	"uploaded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_files_byte_size_check" CHECK ("byte_size" >= 0)
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"audience" "user_kind" NOT NULL,
	"user_id" uuid,
	"kind" "notification_kind" NOT NULL,
	"title" text NOT NULL,
	"body" text,
	"href" text,
	"entity" text,
	"entity_id" uuid,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "outbox_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"topic" text NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "report_exports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"staff_user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"filters" jsonb DEFAULT '{}' NOT NULL,
	"status" "export_status" DEFAULT 'queued'::"export_status" NOT NULL,
	"media_id" uuid,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "report_exports_kind_check" CHECK ("kind" in ('orders_csv', 'orders_xlsx', 'sales', 'campaigns'))
);
--> statement-breakpoint
CREATE TABLE "sms_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"order_id" uuid,
	"phone" text NOT NULL,
	"template_kind" "sms_template_kind" NOT NULL,
	"body" text NOT NULL,
	"provider" text NOT NULL,
	"provider_message_id" text,
	"provider_status" text,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "store_settings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"store_name" text NOT NULL,
	"support_email" text NOT NULL,
	"support_phone" text NOT NULL,
	"pickup_note" text NOT NULL,
	"sms_provider" text NOT NULL,
	"order_sms" text NOT NULL,
	"payment_sms" text NOT NULL,
	"dispatch_sms" text NOT NULL,
	"telegram_url" text,
	"whatsapp_url" text,
	"reservation_minutes" integer DEFAULT 30 NOT NULL,
	"currency" text DEFAULT 'ETB' NOT NULL,
	"timezone" text DEFAULT 'Africa/Addis_Ababa' NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "store_settings_reservation_minutes_check" CHECK (reservation_minutes > 0)
);
--> statement-breakpoint
CREATE TABLE "daily_category_sales_rollups" (
	"day" date,
	"category_id" uuid,
	"quantity" integer DEFAULT 0 NOT NULL,
	"sales_etb" numeric(12,2) DEFAULT '0' NOT NULL,
	CONSTRAINT "daily_category_sales_rollups_pkey" PRIMARY KEY("day","category_id")
);
--> statement-breakpoint
CREATE TABLE "daily_customer_rollups" (
	"day" date,
	"customer_id" uuid,
	"phone" text,
	"orders" integer DEFAULT 0 NOT NULL,
	"spent_etb" numeric(12,2) DEFAULT '0' NOT NULL,
	CONSTRAINT "daily_customer_rollups_pkey" PRIMARY KEY("day","phone")
);
--> statement-breakpoint
CREATE TABLE "daily_payment_method_rollups" (
	"day" date,
	"method" "payment_method",
	"gateway_method" text DEFAULT '',
	"orders" integer DEFAULT 0 NOT NULL,
	"amount_etb" numeric(12,2) DEFAULT '0' NOT NULL,
	"charge_etb" numeric(12,2) DEFAULT '0' NOT NULL,
	CONSTRAINT "daily_payment_method_rollups_pkey" PRIMARY KEY("day","method","gateway_method")
);
--> statement-breakpoint
CREATE TABLE "daily_product_sales_rollups" (
	"day" date,
	"product_id" uuid,
	"quantity" integer DEFAULT 0 NOT NULL,
	"sales_etb" numeric(12,2) DEFAULT '0' NOT NULL,
	CONSTRAINT "daily_product_sales_rollups_pkey" PRIMARY KEY("day","product_id")
);
--> statement-breakpoint
CREATE TABLE "daily_sales_rollups" (
	"day" date PRIMARY KEY,
	"orders_placed" integer DEFAULT 0 NOT NULL,
	"orders_paid" integer DEFAULT 0 NOT NULL,
	"orders_cancelled" integer DEFAULT 0 NOT NULL,
	"gross_sales_etb" numeric(12,2) DEFAULT '0' NOT NULL,
	"discount_etb" numeric(12,2) DEFAULT '0' NOT NULL,
	"delivery_fee_etb" numeric(12,2) DEFAULT '0' NOT NULL,
	"refund_etb" numeric(12,2) DEFAULT '0' NOT NULL,
	"net_sales_etb" numeric(12,2) DEFAULT '0' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inventory_alert_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"product_id" uuid NOT NULL,
	"variant_id" uuid,
	"available_qty" integer NOT NULL,
	"low_stock_at" integer NOT NULL,
	"captured_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "customer_addresses_customer_id_index" ON "customer_addresses" ("customer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "customer_addresses_one_default" ON "customer_addresses" ("customer_id") WHERE "is_default";--> statement-breakpoint
CREATE INDEX "customer_email_verifications_customer_id_index" ON "customer_email_verifications" ("customer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "customer_oauth_accounts_provider_provider_sub_index" ON "customer_oauth_accounts" ("provider","provider_sub");--> statement-breakpoint
CREATE UNIQUE INDEX "customer_oauth_accounts_customer_id_provider_index" ON "customer_oauth_accounts" ("customer_id","provider");--> statement-breakpoint
CREATE INDEX "customer_password_resets_customer_id_index" ON "customer_password_resets" ("customer_id");--> statement-breakpoint
CREATE INDEX "customer_tags_tag_index" ON "customer_tags" ("tag");--> statement-breakpoint
CREATE UNIQUE INDEX "customers_phone_key" ON "customers" ("phone") WHERE "phone" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "customers_email_key" ON "customers" ("email") WHERE "email" is not null;--> statement-breakpoint
CREATE INDEX "customers_blocked_index" ON "customers" ("blocked");--> statement-breakpoint
CREATE INDEX "customers_last_order_at_index" ON "customers" ("last_order_at");--> statement-breakpoint
CREATE INDEX "guest_identities_customer_id_index" ON "guest_identities" ("customer_id");--> statement-breakpoint
CREATE INDEX "login_events_email_created_at_index" ON "login_events" ("email","created_at");--> statement-breakpoint
CREATE INDEX "login_events_ip_created_at_index" ON "login_events" ("ip","created_at");--> statement-breakpoint
CREATE INDEX "login_events_user_id_index" ON "login_events" ("user_id");--> statement-breakpoint
CREATE INDEX "role_permissions_permission_id_index" ON "role_permissions" ("permission_id");--> statement-breakpoint
CREATE INDEX "sessions_user_kind_user_id_index" ON "sessions" ("user_kind","user_id");--> statement-breakpoint
CREATE INDEX "sessions_expires_at_index" ON "sessions" ("expires_at");--> statement-breakpoint
CREATE INDEX "staff_password_resets_staff_user_id_index" ON "staff_password_resets" ("staff_user_id");--> statement-breakpoint
CREATE INDEX "staff_users_role_index" ON "staff_users" ("role");--> statement-breakpoint
CREATE UNIQUE INDEX "attribute_options_attribute_id_value_index" ON "attribute_options" ("attribute_id","value");--> statement-breakpoint
CREATE INDEX "brands_status_index" ON "brands" ("status");--> statement-breakpoint
CREATE INDEX "brands_featured_index" ON "brands" ("featured");--> statement-breakpoint
CREATE INDEX "categories_parent_id_index" ON "categories" ("parent_id");--> statement-breakpoint
CREATE INDEX "categories_status_sort_order_index" ON "categories" ("status","sort_order");--> statement-breakpoint
CREATE INDEX "category_attributes_attribute_id_index" ON "category_attributes" ("attribute_id");--> statement-breakpoint
CREATE INDEX "category_nav_items_category_id_kind_sort_order_index" ON "category_nav_items" ("category_id","kind","sort_order");--> statement-breakpoint
CREATE INDEX "product_accessories_product_id_sort_order_index" ON "product_accessories" ("product_id","sort_order");--> statement-breakpoint
CREATE INDEX "product_attribute_values_attribute_id_value_index" ON "product_attribute_values" ("attribute_id","value");--> statement-breakpoint
CREATE INDEX "product_extra_specs_product_id_sort_order_index" ON "product_extra_specs" ("product_id","sort_order");--> statement-breakpoint
CREATE INDEX "product_images_product_id_sort_order_index" ON "product_images" ("product_id","sort_order");--> statement-breakpoint
CREATE INDEX "product_images_media_id_index" ON "product_images" ("media_id");--> statement-breakpoint
CREATE INDEX "product_price_history_product_id_created_at_index" ON "product_price_history" ("product_id","created_at");--> statement-breakpoint
CREATE INDEX "product_price_history_variant_id_index" ON "product_price_history" ("variant_id");--> statement-breakpoint
CREATE INDEX "product_tags_tag_index" ON "product_tags" ("tag");--> statement-breakpoint
CREATE INDEX "product_variants_product_id_index" ON "product_variants" ("product_id");--> statement-breakpoint
CREATE INDEX "products_status_category_id_index" ON "products" ("status","category_id");--> statement-breakpoint
CREATE INDEX "products_brand_id_index" ON "products" ("brand_id");--> statement-breakpoint
CREATE INDEX "products_featured_status_index" ON "products" ("featured","status");--> statement-breakpoint
CREATE INDEX "products_status_published_at_index" ON "products" ("status","published_at");--> statement-breakpoint
CREATE INDEX "products_search_vector_index" ON "products" USING gin ("search_vector");--> statement-breakpoint
CREATE INDEX "products_price_etb_index" ON "products" ("price_etb");--> statement-breakpoint
CREATE UNIQUE INDEX "sku_registry_owner_kind_owner_id_index" ON "sku_registry" ("owner_kind","owner_id");--> statement-breakpoint
CREATE INDEX "stock_movements_product_id_created_at_index" ON "stock_movements" ("product_id","created_at");--> statement-breakpoint
CREATE INDEX "stock_movements_variant_id_index" ON "stock_movements" ("variant_id");--> statement-breakpoint
CREATE INDEX "stock_movements_order_id_index" ON "stock_movements" ("order_id");--> statement-breakpoint
CREATE INDEX "stock_movements_reason_index" ON "stock_movements" ("reason");--> statement-breakpoint
CREATE INDEX "stock_reservations_status_expires_at_index" ON "stock_reservations" ("status","expires_at");--> statement-breakpoint
CREATE INDEX "stock_reservations_order_id_index" ON "stock_reservations" ("order_id");--> statement-breakpoint
CREATE INDEX "stock_reservations_order_item_id_index" ON "stock_reservations" ("order_item_id");--> statement-breakpoint
CREATE INDEX "stock_reservations_product_id_variant_id_status_index" ON "stock_reservations" ("product_id","variant_id","status");--> statement-breakpoint
CREATE INDEX "cart_items_product_id_index" ON "cart_items" ("product_id");--> statement-breakpoint
CREATE UNIQUE INDEX "carts_customer_id_key" ON "carts" ("customer_id") WHERE "customer_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "carts_guest_id_key" ON "carts" ("guest_id") WHERE "guest_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "carts_guest_token_hash_key" ON "carts" ("guest_token_hash") WHERE "guest_token_hash" is not null;--> statement-breakpoint
CREATE INDEX "compare_items_product_id_index" ON "compare_items" ("product_id");--> statement-breakpoint
CREATE UNIQUE INDEX "compare_lists_customer_id_key" ON "compare_lists" ("customer_id") WHERE "customer_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "compare_lists_guest_id_key" ON "compare_lists" ("guest_id") WHERE "guest_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "recently_viewed_customer_product_key" ON "recently_viewed" ("customer_id","product_id") WHERE "customer_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "recently_viewed_guest_product_key" ON "recently_viewed" ("guest_id","product_id") WHERE "guest_id" is not null;--> statement-breakpoint
CREATE INDEX "recently_viewed_customer_id_viewed_at_index" ON "recently_viewed" ("customer_id","viewed_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "recently_viewed_guest_id_viewed_at_index" ON "recently_viewed" ("guest_id","viewed_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "recently_viewed_product_id_index" ON "recently_viewed" ("product_id");--> statement-breakpoint
CREATE UNIQUE INDEX "wishlists_customer_product_key" ON "wishlists" ("customer_id","product_id") WHERE "customer_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "wishlists_guest_product_key" ON "wishlists" ("guest_id","product_id") WHERE "guest_id" is not null;--> statement-breakpoint
CREATE INDEX "wishlists_product_id_index" ON "wishlists" ("product_id");--> statement-breakpoint
CREATE UNIQUE INDEX "delivery_zones_region_name_index" ON "delivery_zones" ("region","name");--> statement-breakpoint
CREATE INDEX "delivery_zones_active_index" ON "delivery_zones" ("active");--> statement-breakpoint
CREATE INDEX "order_edit_history_order_id_created_at_index" ON "order_edit_history" ("order_id","created_at");--> statement-breakpoint
CREATE INDEX "order_events_order_id_created_at_index" ON "order_events" ("order_id","created_at");--> statement-breakpoint
CREATE INDEX "order_events_created_at_index" ON "order_events" ("created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "order_events_type_index" ON "order_events" ("type");--> statement-breakpoint
CREATE INDEX "order_items_order_id_index" ON "order_items" ("order_id");--> statement-breakpoint
CREATE INDEX "order_items_product_id_index" ON "order_items" ("product_id");--> statement-breakpoint
CREATE INDEX "order_items_variant_id_index" ON "order_items" ("variant_id");--> statement-breakpoint
CREATE INDEX "orders_phone_order_number_index" ON "orders" ("phone","order_number");--> statement-breakpoint
CREATE INDEX "orders_placed_at_index" ON "orders" ("placed_at");--> statement-breakpoint
CREATE INDEX "orders_customer_id_index" ON "orders" ("customer_id");--> statement-breakpoint
CREATE INDEX "orders_guest_id_index" ON "orders" ("guest_id");--> statement-breakpoint
CREATE INDEX "orders_payment_status_index" ON "orders" ("payment_status");--> statement-breakpoint
CREATE INDEX "orders_stage_payment_status_index" ON "orders" ("stage","payment_status");--> statement-breakpoint
CREATE INDEX "shipment_events_order_id_created_at_index" ON "shipment_events" ("order_id","created_at");--> statement-breakpoint
CREATE INDEX "shipment_events_shipment_id_created_at_index" ON "shipment_events" ("shipment_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "shipments_one_current_per_order" ON "shipments" ("order_id") WHERE "is_current";--> statement-breakpoint
CREATE INDEX "shipments_order_id_index" ON "shipments" ("order_id");--> statement-breakpoint
CREATE INDEX "shipments_reference_index" ON "shipments" ("reference");--> statement-breakpoint
CREATE INDEX "shipments_courier_id_index" ON "shipments" ("courier_id");--> statement-breakpoint
CREATE INDEX "shipments_status_index" ON "shipments" ("status");--> statement-breakpoint
CREATE INDEX "bank_receipts_payment_id_index" ON "bank_receipts" ("payment_id");--> statement-breakpoint
CREATE INDEX "bank_receipts_order_id_index" ON "bank_receipts" ("order_id");--> statement-breakpoint
CREATE INDEX "bank_receipts_decision_index" ON "bank_receipts" ("decision");--> statement-breakpoint
CREATE INDEX "chapa_transactions_payment_id_index" ON "chapa_transactions" ("payment_id");--> statement-breakpoint
CREATE INDEX "chapa_transactions_tx_ref_index" ON "chapa_transactions" ("tx_ref");--> statement-breakpoint
CREATE INDEX "chapa_transactions_reference_index" ON "chapa_transactions" ("reference");--> statement-breakpoint
CREATE INDEX "chapa_transactions_order_id_created_at_index" ON "chapa_transactions" ("order_id","created_at");--> statement-breakpoint
CREATE INDEX "chapa_transactions_event_index" ON "chapa_transactions" ("event");--> statement-breakpoint
CREATE UNIQUE INDEX "chapa_webhook_events_delivery_key" ON "chapa_webhook_events" ("tx_ref","event","reference") WHERE "signature_valid" and "tx_ref" is not null and "reference" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "chapa_webhook_events_payload_key" ON "chapa_webhook_events" ("payload_hash") WHERE "signature_valid";--> statement-breakpoint
CREATE INDEX "chapa_webhook_events_tx_ref_index" ON "chapa_webhook_events" ("tx_ref");--> statement-breakpoint
CREATE INDEX "chapa_webhook_events_created_at_index" ON "chapa_webhook_events" ("created_at");--> statement-breakpoint
CREATE INDEX "chapa_webhook_events_payment_id_index" ON "chapa_webhook_events" ("payment_id");--> statement-breakpoint
CREATE INDEX "payment_checks_payment_id_created_at_index" ON "payment_checks" ("payment_id","created_at");--> statement-breakpoint
CREATE INDEX "payment_checks_order_id_index" ON "payment_checks" ("order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payments_gateway_reference_key" ON "payments" ("gateway_reference") WHERE "gateway_reference" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "payments_one_success_per_order" ON "payments" ("order_id") WHERE "status" = 'success';--> statement-breakpoint
CREATE INDEX "payments_order_id_index" ON "payments" ("order_id");--> statement-breakpoint
CREATE INDEX "payments_status_index" ON "payments" ("status");--> statement-breakpoint
CREATE INDEX "payments_method_index" ON "payments" ("method");--> statement-breakpoint
CREATE INDEX "refund_events_refund_id_created_at_index" ON "refund_events" ("refund_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "refunds_one_open_per_order" ON "refunds" ("order_id") WHERE "status" = 'requested';--> statement-breakpoint
CREATE INDEX "refunds_status_index" ON "refunds" ("status");--> statement-breakpoint
CREATE INDEX "refunds_order_id_index" ON "refunds" ("order_id");--> statement-breakpoint
CREATE INDEX "refunds_payment_id_index" ON "refunds" ("payment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "telebirr_transactions_reference_key" ON "telebirr_transactions" ("telebirr_reference") WHERE "telebirr_reference" is not null;--> statement-breakpoint
CREATE INDEX "telebirr_transactions_payment_id_index" ON "telebirr_transactions" ("payment_id");--> statement-breakpoint
CREATE INDEX "telebirr_transactions_order_id_index" ON "telebirr_transactions" ("order_id");--> statement-breakpoint
CREATE INDEX "ad_events_ad_id_created_at_index" ON "ad_events" ("ad_id","created_at");--> statement-breakpoint
CREATE INDEX "ad_events_event_type_created_at_index" ON "ad_events" ("event_type","created_at");--> statement-breakpoint
CREATE INDEX "campaign_touches_campaign_id_index" ON "campaign_touches" ("campaign_id");--> statement-breakpoint
CREATE UNIQUE INDEX "campaign_visits_session_key_utm_campaign_index" ON "campaign_visits" ("session_key","utm_campaign");--> statement-breakpoint
CREATE INDEX "campaign_visits_campaign_id_index" ON "campaign_visits" ("campaign_id");--> statement-breakpoint
CREATE INDEX "campaign_visits_created_at_index" ON "campaign_visits" ("created_at");--> statement-breakpoint
CREATE INDEX "discount_redemptions_discount_id_index" ON "discount_redemptions" ("discount_id");--> statement-breakpoint
CREATE INDEX "discount_redemptions_customer_id_index" ON "discount_redemptions" ("customer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "hero_ads_placement_sort_order_index" ON "hero_ads" ("placement","sort_order");--> statement-breakpoint
CREATE INDEX "hero_ads_placement_status_sort_order_index" ON "hero_ads" ("placement","status","sort_order");--> statement-breakpoint
CREATE INDEX "order_attributions_utm_source_utm_campaign_index" ON "order_attributions" ("utm_source","utm_campaign");--> statement-breakpoint
CREATE INDEX "order_attributions_campaign_id_index" ON "order_attributions" ("campaign_id");--> statement-breakpoint
CREATE INDEX "listing_events_product_id_event_name_created_at_index" ON "listing_events" ("product_id","event_name","created_at");--> statement-breakpoint
CREATE INDEX "listing_events_customer_id_created_at_index" ON "listing_events" ("customer_id","created_at");--> statement-breakpoint
CREATE INDEX "listing_events_guest_id_created_at_index" ON "listing_events" ("guest_id","created_at");--> statement-breakpoint
CREATE INDEX "listing_events_created_at_index" ON "listing_events" ("created_at");--> statement-breakpoint
CREATE INDEX "product_affinity_product_id_score_index" ON "product_affinity" ("product_id","score" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "product_affinity_related_product_id_index" ON "product_affinity" ("related_product_id");--> statement-breakpoint
CREATE INDEX "product_rating_stats_rating_avg_index" ON "product_rating_stats" ("rating_avg");--> statement-breakpoint
CREATE INDEX "product_sales_stats_sold_qty_index" ON "product_sales_stats" ("sold_qty");--> statement-breakpoint
CREATE INDEX "recommendation_impressions_recommended_product_id_created_at_index" ON "recommendation_impressions" ("recommended_product_id","created_at");--> statement-breakpoint
CREATE INDEX "recommendation_impressions_created_at_index" ON "recommendation_impressions" ("created_at");--> statement-breakpoint
CREATE INDEX "review_moderation_events_review_id_created_at_index" ON "review_moderation_events" ("review_id","created_at");--> statement-breakpoint
CREATE INDEX "reviews_product_id_status_created_at_index" ON "reviews" ("product_id","status","created_at");--> statement-breakpoint
CREATE INDEX "reviews_customer_id_index" ON "reviews" ("customer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "reviews_customer_product_key" ON "reviews" ("customer_id","product_id") WHERE "customer_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "reviews_guest_phone_product_key" ON "reviews" ("phone","product_id") WHERE "customer_id" is null and "phone" is not null;--> statement-breakpoint
CREATE INDEX "search_hints_locale_is_active_sort_order_index" ON "search_hints" ("locale","is_active","sort_order");--> statement-breakpoint
CREATE INDEX "search_queries_customer_id_created_at_index" ON "search_queries" ("customer_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "search_queries_guest_id_created_at_index" ON "search_queries" ("guest_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "search_queries_query_normalized_index" ON "search_queries" ("query_normalized");--> statement-breakpoint
CREATE INDEX "search_queries_created_at_index" ON "search_queries" ("created_at");--> statement-breakpoint
CREATE INDEX "search_term_stats_search_count_index" ON "search_term_stats" ("search_count" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "search_term_stats_is_pinned_index" ON "search_term_stats" ("is_pinned");--> statement-breakpoint
CREATE INDEX "quote_events_quote_id_created_at_index" ON "quote_events" ("quote_id","created_at");--> statement-breakpoint
CREATE INDEX "quote_items_quote_id_index" ON "quote_items" ("quote_id");--> statement-breakpoint
CREATE INDEX "quote_items_product_id_index" ON "quote_items" ("product_id");--> statement-breakpoint
CREATE INDEX "quote_requests_status_created_at_index" ON "quote_requests" ("status","created_at");--> statement-breakpoint
CREATE INDEX "quote_requests_customer_id_index" ON "quote_requests" ("customer_id");--> statement-breakpoint
CREATE INDEX "warranty_lookups_ip_created_at_index" ON "warranty_lookups" ("ip","created_at");--> statement-breakpoint
CREATE INDEX "warranty_lookups_created_at_index" ON "warranty_lookups" ("created_at");--> statement-breakpoint
CREATE INDEX "warranty_units_order_id_index" ON "warranty_units" ("order_id");--> statement-breakpoint
CREATE INDEX "warranty_units_phone_index" ON "warranty_units" ("phone");--> statement-breakpoint
CREATE INDEX "audit_logs_entity_entity_id_index" ON "audit_logs" ("entity","entity_id");--> statement-breakpoint
CREATE INDEX "audit_logs_created_at_index" ON "audit_logs" ("created_at");--> statement-breakpoint
CREATE INDEX "audit_logs_staff_user_id_index" ON "audit_logs" ("staff_user_id");--> statement-breakpoint
CREATE INDEX "media_files_kind_index" ON "media_files" ("kind");--> statement-breakpoint
CREATE INDEX "notifications_audience_user_id_created_at_index" ON "notifications" ("audience","user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "notifications_read_at_index" ON "notifications" ("read_at");--> statement-breakpoint
CREATE INDEX "outbox_events_published_at_created_at_index" ON "outbox_events" ("published_at","created_at");--> statement-breakpoint
CREATE INDEX "report_exports_staff_user_id_created_at_index" ON "report_exports" ("staff_user_id","created_at");--> statement-breakpoint
CREATE INDEX "report_exports_status_index" ON "report_exports" ("status");--> statement-breakpoint
CREATE INDEX "sms_messages_order_id_index" ON "sms_messages" ("order_id");--> statement-breakpoint
CREATE INDEX "sms_messages_phone_created_at_index" ON "sms_messages" ("phone","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "store_settings_single_row" ON "store_settings" ((true));--> statement-breakpoint
CREATE INDEX "daily_category_sales_rollups_category_id_day_index" ON "daily_category_sales_rollups" ("category_id","day");--> statement-breakpoint
CREATE INDEX "daily_customer_rollups_phone_index" ON "daily_customer_rollups" ("phone");--> statement-breakpoint
CREATE INDEX "daily_customer_rollups_customer_id_index" ON "daily_customer_rollups" ("customer_id");--> statement-breakpoint
CREATE INDEX "daily_product_sales_rollups_product_id_day_index" ON "daily_product_sales_rollups" ("product_id","day");--> statement-breakpoint
CREATE INDEX "inventory_alert_snapshots_captured_at_index" ON "inventory_alert_snapshots" ("captured_at");--> statement-breakpoint
CREATE INDEX "inventory_alert_snapshots_product_id_index" ON "inventory_alert_snapshots" ("product_id");--> statement-breakpoint
ALTER TABLE "customer_addresses" ADD CONSTRAINT "customer_addresses_customer_id_customers_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "customer_addresses" ADD CONSTRAINT "customer_addresses_zone_id_delivery_zones_id_fkey" FOREIGN KEY ("zone_id") REFERENCES "delivery_zones"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "customer_email_verifications" ADD CONSTRAINT "customer_email_verifications_customer_id_customers_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "customer_oauth_accounts" ADD CONSTRAINT "customer_oauth_accounts_customer_id_customers_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "customer_password_resets" ADD CONSTRAINT "customer_password_resets_customer_id_customers_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "customer_preferences" ADD CONSTRAINT "customer_preferences_customer_id_customers_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "customer_tags" ADD CONSTRAINT "customer_tags_customer_id_customers_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "guest_identities" ADD CONSTRAINT "guest_identities_customer_id_customers_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_role_id_roles_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permission_id_permissions_id_fkey" FOREIGN KEY ("permission_id") REFERENCES "permissions"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "staff_password_resets" ADD CONSTRAINT "staff_password_resets_staff_user_id_staff_users_id_fkey" FOREIGN KEY ("staff_user_id") REFERENCES "staff_users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "staff_users" ADD CONSTRAINT "staff_users_role_roles_code_fkey" FOREIGN KEY ("role") REFERENCES "roles"("code");--> statement-breakpoint
ALTER TABLE "attribute_options" ADD CONSTRAINT "attribute_options_attribute_id_attributes_id_fkey" FOREIGN KEY ("attribute_id") REFERENCES "attributes"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "brands" ADD CONSTRAINT "brands_logo_media_id_media_files_id_fkey" FOREIGN KEY ("logo_media_id") REFERENCES "media_files"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_parent_id_categories_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "categories"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_featured_image_media_id_media_files_id_fkey" FOREIGN KEY ("featured_image_media_id") REFERENCES "media_files"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "category_attributes" ADD CONSTRAINT "category_attributes_category_id_categories_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "category_attributes" ADD CONSTRAINT "category_attributes_attribute_id_attributes_id_fkey" FOREIGN KEY ("attribute_id") REFERENCES "attributes"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "category_nav_items" ADD CONSTRAINT "category_nav_items_category_id_categories_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "category_nav_items" ADD CONSTRAINT "category_nav_items_image_media_id_media_files_id_fkey" FOREIGN KEY ("image_media_id") REFERENCES "media_files"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "category_nav_items" ADD CONSTRAINT "category_nav_items_brand_id_brands_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "brands"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "product_accessories" ADD CONSTRAINT "product_accessories_product_id_products_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "product_attribute_values" ADD CONSTRAINT "product_attribute_values_product_id_products_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "product_attribute_values" ADD CONSTRAINT "product_attribute_values_attribute_id_attributes_id_fkey" FOREIGN KEY ("attribute_id") REFERENCES "attributes"("id");--> statement-breakpoint
ALTER TABLE "product_extra_specs" ADD CONSTRAINT "product_extra_specs_product_id_products_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "product_images" ADD CONSTRAINT "product_images_product_id_products_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "product_images" ADD CONSTRAINT "product_images_media_id_media_files_id_fkey" FOREIGN KEY ("media_id") REFERENCES "media_files"("id");--> statement-breakpoint
ALTER TABLE "product_price_history" ADD CONSTRAINT "product_price_history_product_id_products_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id");--> statement-breakpoint
ALTER TABLE "product_price_history" ADD CONSTRAINT "product_price_history_variant_id_product_variants_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id");--> statement-breakpoint
ALTER TABLE "product_price_history" ADD CONSTRAINT "product_price_history_staff_user_id_staff_users_id_fkey" FOREIGN KEY ("staff_user_id") REFERENCES "staff_users"("id");--> statement-breakpoint
ALTER TABLE "product_tags" ADD CONSTRAINT "product_tags_product_id_products_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_product_id_products_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id");--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_brand_id_brands_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "brands"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_category_id_categories_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_product_id_products_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id");--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_variant_id_product_variants_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id");--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_order_id_orders_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id");--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_staff_user_id_staff_users_id_fkey" FOREIGN KEY ("staff_user_id") REFERENCES "staff_users"("id");--> statement-breakpoint
ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservations_order_id_orders_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id");--> statement-breakpoint
ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservations_order_item_id_order_items_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "order_items"("id");--> statement-breakpoint
ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservations_product_id_products_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id");--> statement-breakpoint
ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservations_variant_id_product_variants_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id");--> statement-breakpoint
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_cart_id_carts_id_fkey" FOREIGN KEY ("cart_id") REFERENCES "carts"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_product_id_products_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_variant_id_product_variants_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "carts" ADD CONSTRAINT "carts_customer_id_customers_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "carts" ADD CONSTRAINT "carts_guest_id_guest_identities_id_fkey" FOREIGN KEY ("guest_id") REFERENCES "guest_identities"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "compare_items" ADD CONSTRAINT "compare_items_compare_list_id_compare_lists_id_fkey" FOREIGN KEY ("compare_list_id") REFERENCES "compare_lists"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "compare_items" ADD CONSTRAINT "compare_items_product_id_products_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "compare_lists" ADD CONSTRAINT "compare_lists_customer_id_customers_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "compare_lists" ADD CONSTRAINT "compare_lists_guest_id_guest_identities_id_fkey" FOREIGN KEY ("guest_id") REFERENCES "guest_identities"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "recently_viewed" ADD CONSTRAINT "recently_viewed_customer_id_customers_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "recently_viewed" ADD CONSTRAINT "recently_viewed_guest_id_guest_identities_id_fkey" FOREIGN KEY ("guest_id") REFERENCES "guest_identities"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "recently_viewed" ADD CONSTRAINT "recently_viewed_product_id_products_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "wishlists" ADD CONSTRAINT "wishlists_customer_id_customers_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "wishlists" ADD CONSTRAINT "wishlists_guest_id_guest_identities_id_fkey" FOREIGN KEY ("guest_id") REFERENCES "guest_identities"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "wishlists" ADD CONSTRAINT "wishlists_product_id_products_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "order_edit_history" ADD CONSTRAINT "order_edit_history_order_id_orders_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id");--> statement-breakpoint
ALTER TABLE "order_edit_history" ADD CONSTRAINT "order_edit_history_staff_user_id_staff_users_id_fkey" FOREIGN KEY ("staff_user_id") REFERENCES "staff_users"("id");--> statement-breakpoint
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_order_id_orders_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id");--> statement-breakpoint
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_staff_user_id_staff_users_id_fkey" FOREIGN KEY ("staff_user_id") REFERENCES "staff_users"("id");--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_id_orders_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id");--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_product_id_products_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id");--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_variant_id_product_variants_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id");--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_customer_id_customers_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_guest_id_guest_identities_id_fkey" FOREIGN KEY ("guest_id") REFERENCES "guest_identities"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_zone_id_delivery_zones_id_fkey" FOREIGN KEY ("zone_id") REFERENCES "delivery_zones"("id");--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_discount_id_discount_codes_id_fkey" FOREIGN KEY ("discount_id") REFERENCES "discount_codes"("id");--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_cod_collected_by_staff_users_id_fkey" FOREIGN KEY ("cod_collected_by") REFERENCES "staff_users"("id");--> statement-breakpoint
ALTER TABLE "shipment_events" ADD CONSTRAINT "shipment_events_shipment_id_shipments_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipments"("id");--> statement-breakpoint
ALTER TABLE "shipment_events" ADD CONSTRAINT "shipment_events_order_id_orders_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id");--> statement-breakpoint
ALTER TABLE "shipment_events" ADD CONSTRAINT "shipment_events_staff_user_id_staff_users_id_fkey" FOREIGN KEY ("staff_user_id") REFERENCES "staff_users"("id");--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_order_id_orders_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id");--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_courier_id_couriers_id_fkey" FOREIGN KEY ("courier_id") REFERENCES "couriers"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_staff_user_id_staff_users_id_fkey" FOREIGN KEY ("staff_user_id") REFERENCES "staff_users"("id");--> statement-breakpoint
ALTER TABLE "bank_receipts" ADD CONSTRAINT "bank_receipts_payment_id_payments_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id");--> statement-breakpoint
ALTER TABLE "bank_receipts" ADD CONSTRAINT "bank_receipts_order_id_orders_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id");--> statement-breakpoint
ALTER TABLE "bank_receipts" ADD CONSTRAINT "bank_receipts_media_id_media_files_id_fkey" FOREIGN KEY ("media_id") REFERENCES "media_files"("id");--> statement-breakpoint
ALTER TABLE "bank_receipts" ADD CONSTRAINT "bank_receipts_reviewed_by_staff_users_id_fkey" FOREIGN KEY ("reviewed_by") REFERENCES "staff_users"("id");--> statement-breakpoint
ALTER TABLE "chapa_transactions" ADD CONSTRAINT "chapa_transactions_payment_id_payments_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id");--> statement-breakpoint
ALTER TABLE "chapa_transactions" ADD CONSTRAINT "chapa_transactions_order_id_orders_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id");--> statement-breakpoint
ALTER TABLE "chapa_webhook_events" ADD CONSTRAINT "chapa_webhook_events_payment_id_payments_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id");--> statement-breakpoint
ALTER TABLE "payment_checks" ADD CONSTRAINT "payment_checks_payment_id_payments_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id");--> statement-breakpoint
ALTER TABLE "payment_checks" ADD CONSTRAINT "payment_checks_order_id_orders_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id");--> statement-breakpoint
ALTER TABLE "payment_checks" ADD CONSTRAINT "payment_checks_staff_user_id_staff_users_id_fkey" FOREIGN KEY ("staff_user_id") REFERENCES "staff_users"("id");--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_order_id_orders_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id");--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_receipt_media_id_media_files_id_fkey" FOREIGN KEY ("receipt_media_id") REFERENCES "media_files"("id");--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_verified_by_staff_users_id_fkey" FOREIGN KEY ("verified_by") REFERENCES "staff_users"("id");--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_rejected_by_staff_users_id_fkey" FOREIGN KEY ("rejected_by") REFERENCES "staff_users"("id");--> statement-breakpoint
ALTER TABLE "refund_events" ADD CONSTRAINT "refund_events_refund_id_refunds_id_fkey" FOREIGN KEY ("refund_id") REFERENCES "refunds"("id");--> statement-breakpoint
ALTER TABLE "refund_events" ADD CONSTRAINT "refund_events_staff_user_id_staff_users_id_fkey" FOREIGN KEY ("staff_user_id") REFERENCES "staff_users"("id");--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_order_id_orders_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id");--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_payment_id_payments_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id");--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_requested_by_staff_users_id_fkey" FOREIGN KEY ("requested_by") REFERENCES "staff_users"("id");--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_refunded_by_staff_users_id_fkey" FOREIGN KEY ("refunded_by") REFERENCES "staff_users"("id");--> statement-breakpoint
ALTER TABLE "telebirr_transactions" ADD CONSTRAINT "telebirr_transactions_payment_id_payments_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id");--> statement-breakpoint
ALTER TABLE "telebirr_transactions" ADD CONSTRAINT "telebirr_transactions_order_id_orders_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id");--> statement-breakpoint
ALTER TABLE "ad_daily_stats" ADD CONSTRAINT "ad_daily_stats_ad_id_hero_ads_id_fkey" FOREIGN KEY ("ad_id") REFERENCES "hero_ads"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "ad_events" ADD CONSTRAINT "ad_events_ad_id_hero_ads_id_fkey" FOREIGN KEY ("ad_id") REFERENCES "hero_ads"("id");--> statement-breakpoint
ALTER TABLE "campaign_daily_stats" ADD CONSTRAINT "campaign_daily_stats_campaign_id_campaigns_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "campaign_touches" ADD CONSTRAINT "campaign_touches_campaign_id_campaigns_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id");--> statement-breakpoint
ALTER TABLE "campaign_visits" ADD CONSTRAINT "campaign_visits_campaign_id_campaigns_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id");--> statement-breakpoint
ALTER TABLE "discount_redemptions" ADD CONSTRAINT "discount_redemptions_discount_id_discount_codes_id_fkey" FOREIGN KEY ("discount_id") REFERENCES "discount_codes"("id");--> statement-breakpoint
ALTER TABLE "discount_redemptions" ADD CONSTRAINT "discount_redemptions_order_id_orders_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id");--> statement-breakpoint
ALTER TABLE "discount_redemptions" ADD CONSTRAINT "discount_redemptions_customer_id_customers_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "hero_ads" ADD CONSTRAINT "hero_ads_image_media_id_media_files_id_fkey" FOREIGN KEY ("image_media_id") REFERENCES "media_files"("id");--> statement-breakpoint
ALTER TABLE "hero_ads" ADD CONSTRAINT "hero_ads_created_by_staff_users_id_fkey" FOREIGN KEY ("created_by") REFERENCES "staff_users"("id");--> statement-breakpoint
ALTER TABLE "order_attributions" ADD CONSTRAINT "order_attributions_order_id_orders_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id");--> statement-breakpoint
ALTER TABLE "order_attributions" ADD CONSTRAINT "order_attributions_campaign_id_campaigns_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id");--> statement-breakpoint
ALTER TABLE "listing_events" ADD CONSTRAINT "listing_events_product_id_products_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "product_affinity" ADD CONSTRAINT "product_affinity_product_id_products_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "product_affinity" ADD CONSTRAINT "product_affinity_related_product_id_products_id_fkey" FOREIGN KEY ("related_product_id") REFERENCES "products"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "product_rating_stats" ADD CONSTRAINT "product_rating_stats_product_id_products_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "product_sales_stats" ADD CONSTRAINT "product_sales_stats_product_id_products_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "recommendation_impressions" ADD CONSTRAINT "recommendation_impressions_tq2Dk0H7qy8L_fkey" FOREIGN KEY ("recommended_product_id") REFERENCES "products"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "review_moderation_events" ADD CONSTRAINT "review_moderation_events_review_id_reviews_id_fkey" FOREIGN KEY ("review_id") REFERENCES "reviews"("id");--> statement-breakpoint
ALTER TABLE "review_moderation_events" ADD CONSTRAINT "review_moderation_events_staff_user_id_staff_users_id_fkey" FOREIGN KEY ("staff_user_id") REFERENCES "staff_users"("id");--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_product_id_products_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id");--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_customer_id_customers_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_order_id_orders_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id");--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_order_item_id_order_items_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "order_items"("id");--> statement-breakpoint
ALTER TABLE "search_queries" ADD CONSTRAINT "search_queries_customer_id_customers_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "search_queries" ADD CONSTRAINT "search_queries_guest_id_guest_identities_id_fkey" FOREIGN KEY ("guest_id") REFERENCES "guest_identities"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "search_queries" ADD CONSTRAINT "search_queries_clicked_product_id_products_id_fkey" FOREIGN KEY ("clicked_product_id") REFERENCES "products"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "quote_events" ADD CONSTRAINT "quote_events_quote_id_quote_requests_id_fkey" FOREIGN KEY ("quote_id") REFERENCES "quote_requests"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "quote_events" ADD CONSTRAINT "quote_events_staff_user_id_staff_users_id_fkey" FOREIGN KEY ("staff_user_id") REFERENCES "staff_users"("id");--> statement-breakpoint
ALTER TABLE "quote_items" ADD CONSTRAINT "quote_items_quote_id_quote_requests_id_fkey" FOREIGN KEY ("quote_id") REFERENCES "quote_requests"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "quote_items" ADD CONSTRAINT "quote_items_product_id_products_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id");--> statement-breakpoint
ALTER TABLE "quote_requests" ADD CONSTRAINT "quote_requests_customer_id_customers_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "warranty_units" ADD CONSTRAINT "warranty_units_order_id_orders_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id");--> statement-breakpoint
ALTER TABLE "warranty_units" ADD CONSTRAINT "warranty_units_order_item_id_order_items_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "order_items"("id");--> statement-breakpoint
ALTER TABLE "warranty_units" ADD CONSTRAINT "warranty_units_product_id_products_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id");--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_staff_user_id_staff_users_id_fkey" FOREIGN KEY ("staff_user_id") REFERENCES "staff_users"("id");--> statement-breakpoint
ALTER TABLE "report_exports" ADD CONSTRAINT "report_exports_staff_user_id_staff_users_id_fkey" FOREIGN KEY ("staff_user_id") REFERENCES "staff_users"("id");--> statement-breakpoint
ALTER TABLE "report_exports" ADD CONSTRAINT "report_exports_media_id_media_files_id_fkey" FOREIGN KEY ("media_id") REFERENCES "media_files"("id");--> statement-breakpoint
ALTER TABLE "sms_messages" ADD CONSTRAINT "sms_messages_order_id_orders_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id");--> statement-breakpoint
ALTER TABLE "store_settings" ADD CONSTRAINT "store_settings_updated_by_staff_users_id_fkey" FOREIGN KEY ("updated_by") REFERENCES "staff_users"("id");--> statement-breakpoint
ALTER TABLE "daily_category_sales_rollups" ADD CONSTRAINT "daily_category_sales_rollups_category_id_categories_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "daily_product_sales_rollups" ADD CONSTRAINT "daily_product_sales_rollups_product_id_products_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "inventory_alert_snapshots" ADD CONSTRAINT "inventory_alert_snapshots_product_id_products_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "inventory_alert_snapshots" ADD CONSTRAINT "inventory_alert_snapshots_variant_id_product_variants_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE CASCADE;
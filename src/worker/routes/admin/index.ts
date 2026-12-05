import { Hono } from "hono";
import type { AppBindings } from "../../types";
import { requireAuth } from "../../middleware/auth";
import dashboard from "./dashboard";
import content from "./content";
import comments from "./comments";
import media from "./media";
import themes from "./themes";
import plugins from "./plugins";
import users from "./users";
import settings from "./settings";
import navigation from "./navigation";
import system from "./system";

const admin = new Hono<AppBindings>();

admin.use("*", requireAuth());

admin.route("/dashboard", dashboard);
admin.route("/", content);
admin.route("/comments", comments);
admin.route("/media", media);
admin.route("/themes", themes);
admin.route("/plugins", plugins);
admin.route("/users", users);
admin.route("/settings", settings);
admin.route("/navigation", navigation);
admin.route("/system", system);

export default admin;

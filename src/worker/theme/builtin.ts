import type { ThemePackage } from "../../shared/theme";

import defaultManifest from "../../../themes/default/theme.json";
import paperManifest from "../../../themes/paper/theme.json";

import dLayout from "../../../themes/default/templates/layout.html";
import dHeader from "../../../themes/default/templates/partials/header.html";
import dFooter from "../../../themes/default/templates/partials/footer.html";
import dCard from "../../../themes/default/templates/partials/post-card.html";
import dPagination from "../../../themes/default/templates/partials/pagination.html";
import dComments from "../../../themes/default/templates/partials/comments.html";
import dIndex from "../../../themes/default/templates/index.html";
import dPost from "../../../themes/default/templates/post.html";
import dPage from "../../../themes/default/templates/page.html";
import dArchive from "../../../themes/default/templates/archive.html";
import dCategory from "../../../themes/default/templates/category.html";
import dTag from "../../../themes/default/templates/tag.html";
import dSearch from "../../../themes/default/templates/search.html";
import dCategories from "../../../themes/default/templates/categories.html";
import dTags from "../../../themes/default/templates/tags.html";
import d404 from "../../../themes/default/templates/404.html";
import dCss from "../../../themes/default/assets/style.css";

import pLayout from "../../../themes/paper/templates/layout.html";
import pIndex from "../../../themes/paper/templates/index.html";
import pPost from "../../../themes/paper/templates/post.html";
import pPage from "../../../themes/paper/templates/page.html";
import pArchive from "../../../themes/paper/templates/archive.html";
import pCategory from "../../../themes/paper/templates/category.html";
import pTag from "../../../themes/paper/templates/tag.html";
import pSearch from "../../../themes/paper/templates/search.html";
import pCategories from "../../../themes/paper/templates/categories.html";
import pTags from "../../../themes/paper/templates/tags.html";
import p404 from "../../../themes/paper/templates/404.html";
import pCss from "../../../themes/paper/assets/style.css";

export const DEFAULT_THEME: ThemePackage = {
  ...(defaultManifest as unknown as ThemePackage),
  files: {
    "templates/layout.html": dLayout,
    "templates/index.html": dIndex,
    "templates/post.html": dPost,
    "templates/page.html": dPage,
    "templates/archive.html": dArchive,
    "templates/category.html": dCategory,
    "templates/tag.html": dTag,
    "templates/search.html": dSearch,
    "templates/categories.html": dCategories,
    "templates/tags.html": dTags,
    "templates/404.html": d404,
    "templates/partials/header.html": dHeader,
    "templates/partials/footer.html": dFooter,
    "templates/partials/post-card.html": dCard,
    "templates/partials/pagination.html": dPagination,
    "templates/partials/comments.html": dComments,
    "assets/style.css": dCss,
  },
};

export const PAPER_THEME: ThemePackage = {
  ...(paperManifest as unknown as ThemePackage),
  files: {
    "templates/layout.html": pLayout,
    "templates/index.html": pIndex,
    "templates/post.html": pPost,
    "templates/page.html": pPage,
    "templates/archive.html": pArchive,
    "templates/category.html": pCategory,
    "templates/tag.html": pTag,
    "templates/search.html": pSearch,
    "templates/categories.html": pCategories,
    "templates/tags.html": pTags,
    "templates/404.html": p404,
    "assets/style.css": pCss,
  },
};

export const BUILTIN_THEMES: ThemePackage[] = [DEFAULT_THEME, PAPER_THEME];

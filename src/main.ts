import '@fontsource-variable/geist'; // fonts and icons ship with the portal: no other website has to answer first
import '@fontsource-variable/geist-mono';
import '@phosphor-icons/web/regular';
import './styles.css';
import './ui/theme.css'; // new look (design system shared by super admin, admin and client)
import { boot } from './app';

document.documentElement.dataset.site = import.meta.env.MODE; // the test server shows a label (theme.css)
boot();

import { createContext, useContext } from 'react';
import { velaResolver, type FileIconResolver } from '../../lib/iconThemes/resolver';

/** Current file icon resolver. Without a provider the built-in Vela theme is used. */
export const IconThemeContext = createContext<FileIconResolver>(velaResolver);

export const useFileIconResolver = () => useContext(IconThemeContext);

FROM php:8.5-apache

# Enable required Apache modules and optional MySQL/MariaDB PDO driver
RUN a2enmod rewrite headers \
    && docker-php-ext-install -j"$(nproc)" pdo_mysql

# Configure Apache DocumentRoot to /var/www/html/public and hide server signature
ENV APACHE_DOCUMENT_ROOT=/var/www/html/public
RUN sed -ri -e 's!/var/www/html!${APACHE_DOCUMENT_ROOT}!g' /etc/apache2/sites-available/*.conf \
    && sed -ri -e 's!/var/www/!${APACHE_DOCUMENT_ROOT}!g' /etc/apache2/apache2.conf /etc/apache2/conf-available/*.conf \
    && printf '\nServerTokens Prod\nServerSignature Off\n<Directory /var/www/html/public>\n    Options -Indexes -MultiViews\n    AllowOverride All\n    Require all granted\n</Directory>\n' > /etc/apache2/conf-available/zzz-black-music-security.conf \
    && a2enconf zzz-black-music-security

# Hardened PHP 8.5 runtime configuration (zero error disclosure, zero buffering for audio streaming)
RUN printf '%s\n' \
    'expose_php = Off' \
    'display_errors = Off' \
    'display_startup_errors = Off' \
    'html_errors = Off' \
    'log_errors = On' \
    'output_buffering = Off' \
    'zlib.output_compression = Off' \
    'session.use_strict_mode = 1' \
    'session.use_only_cookies = 1' \
    'session.use_trans_sid = 0' \
    'session.cookie_httponly = 1' \
    'session.cookie_samesite = Lax' \
    > /usr/local/etc/php/conf.d/99-black-music.ini

WORKDIR /var/www/html

COPY php/public /var/www/html/public
COPY php/src /var/www/html/src
COPY php/storage/.htaccess /var/www/html/storage/.htaccess
COPY php/storage/.gitkeep /var/www/html/storage/.gitkeep

RUN mkdir -p /var/www/html/storage/sessions /var/www/html/storage/logs \
    && chown -R www-data:www-data /var/www/html/storage \
    && chmod 700 /var/www/html/storage /var/www/html/storage/sessions /var/www/html/storage/logs

EXPOSE 80

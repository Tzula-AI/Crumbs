#include <stdbool.h>
#include <stddef.h>

typedef struct objc_object *id;
typedef struct objc_selector *SEL;
typedef struct { double x, y, width, height; } Rect;
typedef struct napi_env__ *napi_env;
typedef struct napi_value__ *napi_value;
typedef struct napi_callback_info__ *napi_callback_info;
typedef napi_value (*napi_callback)(napi_env, napi_callback_info);

extern id objc_getClass(const char *name);
extern SEL sel_registerName(const char *name);
extern void objc_msgSend(void);
#ifdef __x86_64__
extern void objc_msgSend_stret(void);
#endif

extern int napi_get_cb_info(napi_env, napi_callback_info, size_t *, napi_value *, napi_value *, void **);
extern int napi_get_buffer_info(napi_env, napi_value, void **, size_t *);
extern int napi_get_typedarray_info(napi_env, napi_value, int *, size_t *, void **, napi_value *, size_t *);
extern int napi_get_value_double(napi_env, napi_value, double *);
extern int napi_get_boolean(napi_env, bool, napi_value *);
extern int napi_set_named_property(napi_env, napi_value, const char *, napi_value);
extern int napi_create_function(napi_env, const char *, size_t, napi_callback, void *, napi_value *);

#define SEND(type, ...) ((type(*)(id, SEL, ##__VA_ARGS__))objc_msgSend)
enum { STYLE_CLEAR = 1, BELOW = -1, FLOAT64 = 8, NUMBERS_PER_AREA = 5, MOST_AREAS = 8 };

static bool responds(id object, const char *name) {
  return SEND(bool, SEL)(object, sel_registerName("respondsToSelector:"), sel_registerName(name));
}

static Rect bounds_of(id view) {
#ifdef __x86_64__
  Rect bounds;
  ((void (*)(Rect *, id, SEL))objc_msgSend_stret)(&bounds, view, sel_registerName("bounds"));
  return bounds;
#else
  return SEND(Rect)(view, sel_registerName("bounds"));
#endif
}

static bool stay_in_background(id view) {
  id window = view ? SEND(id)(view, sel_registerName("window")) : NULL;
  if (!window || !responds(window, "_setPreventsActivation:")) return false;
  SEND(void, bool)(window, sel_registerName("_setPreventsActivation:"), true);
  return true;
}

static id glass_after(id container, id glass_class, unsigned long *from) {
  id views = SEND(id)(container, sel_registerName("subviews"));
  unsigned long count = SEND(unsigned long)(views, sel_registerName("count"));
  while (*from < count) {
    id view = SEND(id, unsigned long)(views, sel_registerName("objectAtIndex:"), (*from)++);
    if (SEND(bool, id)(view, sel_registerName("isKindOfClass:"), glass_class)) return view;
  }
  return NULL;
}

static id new_glass(id container, id glass_class, Rect frame, double shade) {
  id glass = SEND(id, Rect)(SEND(id)(glass_class, sel_registerName("alloc")), sel_registerName("initWithFrame:"), frame);
  if (!glass || !responds(glass, "setCornerRadius:")) return NULL;
  if (responds(glass, "setStyle:")) SEND(void, long)(glass, sel_registerName("setStyle:"), STYLE_CLEAR);
  if (responds(glass, "setTintColor:")) {
    id tint = SEND(id, double, double)(objc_getClass("NSColor"), sel_registerName("colorWithWhite:alpha:"), 0.0, shade);
    SEND(void, id)(glass, sel_registerName("setTintColor:"), tint);
  }
  SEND(void, id, long, id)(container, sel_registerName("addSubview:positioned:relativeTo:"), glass, BELOW, NULL);
  SEND(void)(glass, sel_registerName("release"));
  return glass;
}

static bool set_glass(id container, const double *areas, size_t count, double shade) {
  id glass_class = objc_getClass("NSGlassEffectView");
  if (!glass_class || !container) return false;
  double height = bounds_of(container).height;
  id kept[MOST_AREAS];
  size_t known = 0;
  unsigned long from = 0;
  for (id glass; known < MOST_AREAS && (glass = glass_after(container, glass_class, &from));) kept[known++] = glass;
  for (size_t index = 0; index < count && index < MOST_AREAS; index++) {
    const double *area = areas + index * NUMBERS_PER_AREA;
    Rect frame = { area[0], height - area[1] - area[3], area[2], area[3] };
    id glass = index < known ? kept[index] : new_glass(container, glass_class, frame, shade);
    if (!glass) return false;
    SEND(void, Rect)(glass, sel_registerName("setFrame:"), frame);
    SEND(void, double)(glass, sel_registerName("setCornerRadius:"), area[4]);
    SEND(void, bool)(glass, sel_registerName("setHidden:"), false);
  }
  for (size_t index = count; index < known; index++) SEND(void, bool)(kept[index], sel_registerName("setHidden:"), true);
  return true;
}

static napi_value answer_with(napi_env env, bool value) {
  napi_value answer = NULL;
  napi_get_boolean(env, value, &answer);
  return answer;
}

static bool handle_in(napi_env env, napi_value buffer, id *view) {
  void *handle = NULL;
  size_t length = 0;
  if (napi_get_buffer_info(env, buffer, &handle, &length) || length < sizeof(id)) return false;
  *view = *(id *)handle;
  return true;
}

static napi_value prevent_activation(napi_env env, napi_callback_info info) {
  size_t count = 1;
  napi_value given[1];
  id view = NULL;
  bool is_done = !napi_get_cb_info(env, info, &count, given, NULL, NULL) && count == 1 && handle_in(env, given[0], &view) && stay_in_background(view);
  return answer_with(env, is_done);
}

static napi_value set_glass_areas(napi_env env, napi_callback_info info) {
  size_t count = 3, length = 0;
  napi_value given[3];
  id view = NULL;
  void *numbers = NULL;
  int type = 0;
  double shade = 0;
  bool is_set = !napi_get_cb_info(env, info, &count, given, NULL, NULL) && count == 3
    && handle_in(env, given[0], &view)
    && !napi_get_typedarray_info(env, given[1], &type, &length, &numbers, NULL, NULL) && type == FLOAT64
    && !napi_get_value_double(env, given[2], &shade)
    && set_glass(view, numbers, length / NUMBERS_PER_AREA, shade);
  return answer_with(env, is_set);
}

__attribute__((visibility("default"))) napi_value napi_register_module_v1(napi_env env, napi_value exports) {
  napi_value glass = NULL, activation = NULL;
  if (!napi_create_function(env, "setGlass", 8, set_glass_areas, NULL, &glass)) napi_set_named_property(env, exports, "setGlass", glass);
  if (!napi_create_function(env, "preventActivation", 17, prevent_activation, NULL, &activation)) napi_set_named_property(env, exports, "preventActivation", activation);
  return exports;
}
